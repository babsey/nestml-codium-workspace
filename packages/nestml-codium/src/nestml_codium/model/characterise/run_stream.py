"""The events of one run of the worker as an iterator that can be cancelled, and the two helpers that stop a worker and
say why a run ended (split from ``runner.py``)."""

from __future__ import annotations

import contextlib
import os
import signal
import subprocess
from collections.abc import Callable, Iterator


def kill(proc: subprocess.Popen) -> None:
    """Stop the worker and everything it started (its own process group, on POSIX)."""
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except (AttributeError, ProcessLookupError, PermissionError, OSError):
        proc.kill()


class RunStream:
    """The events of a run, as an iterator that can be cancelled from another thread.

    A listener that is gone (a model was switched to, Stop was pressed) cancels it: the worker is killed, which ends the
    stream wherever it is waiting, and nothing is kept of a run that did not finish."""

    def __init__(self, make: Callable[[dict], Iterator[dict]]) -> None:
        self._state: dict = {}
        self._events = make(self._state)

    def __iter__(self) -> RunStream:
        return self

    def __next__(self) -> dict:
        return next(self._events)

    def cancel(self) -> None:
        self._state["cancelled"] = True
        proc = self._state.get("proc")
        if proc is not None and proc.poll() is None:
            kill(proc)

    def close(self) -> None:
        """Cancel, and close the generator when nothing is running in it (when something is, it ends by itself)."""
        self.cancel()
        with contextlib.suppress(
            ValueError
        ):  # "generator already executing": another thread is reading, the kill ends it
            self._events.close()


def verdict(verdict: str, message: str) -> dict:
    return {"part": "verdict", "data": {"verdict": verdict, "detail": message, "findings": []}}
