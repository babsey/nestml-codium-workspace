"""A fetch from inside the app: one job at a time, in a thread, with a progress log the page can poll.

The docs and the library are downloaded by blocking functions (``knowledge/``). The page starts them from a button and
watches them, so each runs in a thread and keeps a small status. The output folders are the ones of the core (never a
path from the page), and only the fixed GitHub hosts are asked (``knowledge/models_fetch.http_get``).
"""

from __future__ import annotations

import threading
from collections.abc import Callable
from datetime import UTC, datetime

from nestml_codium.core.workspace import ConflictError

MAX_LOG_LINES = 200


class AlreadyRunning(ConflictError):
    """A fetch of this kind is in progress; there is one at a time."""

    def __init__(self, message: str) -> None:
        super().__init__(message, "")


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


class FetchJob:
    """*work* gets a function that adds a line to the log and returns the result (a dict) of the fetch."""

    def __init__(self, name: str, work: Callable[[Callable[[str], None]], dict]) -> None:
        self.name = name
        self._work = work
        self._lock = threading.Lock()
        self._thread: threading.Thread | None = None
        self._state: dict = {
            "state": "idle",  # idle, running, done, error
            "log": [],
            "error": None,
            "started_at": None,
            "finished_at": None,
            "result": None,
        }

    def status(self) -> dict:
        with self._lock:
            return {**self._state, "log": list(self._state["log"])}

    def start(self) -> dict:
        """Begin the fetch; AlreadyRunning when one runs."""
        with self._lock:
            if self._state["state"] == "running":
                raise AlreadyRunning(f"a {self.name} fetch is already running")
            self._state.update(state="running", log=[], error=None, started_at=_now(), finished_at=None, result=None)
            self._thread = threading.Thread(target=self._run, name=f"{self.name}-fetch", daemon=True)
        self._thread.start()
        return self.status()

    def wait(self, timeout: float | None = None) -> None:
        """Block until the running fetch ends (for tests and shutdown)."""
        thread = self._thread
        if thread:
            thread.join(timeout)

    def _log(self, line: str) -> None:
        with self._lock:
            log = self._state["log"]
            log.append(line)
            del log[:-MAX_LOG_LINES]

    def _finish(self, state: str, error: str | None = None, result: dict | None = None) -> None:
        with self._lock:
            self._state.update(state=state, error=error, result=result, finished_at=_now())

    def _run(self) -> None:
        try:
            self._finish("done", result=self._work(self._log))
        except (OSError, ValueError, LookupError) as exc:  # FetchError is a ValueError
            self._finish("error", f"{type(exc).__name__}: {exc}")
        finally:
            with self._lock:
                stuck = self._state["state"] == "running"
            if stuck:  # something not listed above: the page must not wait for ever
                self._finish("error", "the fetch stopped unexpectedly")
