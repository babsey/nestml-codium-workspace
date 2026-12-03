"""Run the characterisation worker: one process per call (killed, with its process group, on timeout or when nobody
listens any more), one at a time, finished results cached by the hash of the code and the options.

``stream`` yields the events of the worker (see ``events.py``) as they come, so that the quick figures can be shown
while the slow one is still being made; ``run`` adds them up. A finished result is kept in memory and, when there is
a store, in a file. A listener that stops (the generator is closed) stops the worker: switching to another model
cancels the run.
"""

from __future__ import annotations

import contextlib
import json
import os
import signal
import subprocess
import sys
import threading
import time
from collections import OrderedDict
from collections.abc import Callable, Iterator

from nestml_codium.model.characterise.events import fresh, merge
from nestml_codium.model.characterise.options import parse_options
from nestml_codium.model.characterise.store import ResultStore, result_key
from nestml_codium.model.validate.checker import ensure_checkable

TIMEOUT_S = 150
CACHE_SIZE = 16
DETERMINISTIC = {"ok", "model_errors", "cannot_simulate"}  # the same code and options give the same result


def _kill(proc: subprocess.Popen) -> None:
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
            _kill(proc)

    def close(self) -> None:
        """Cancel, and close the generator when nothing is running in it (when something is, it ends by itself)."""
        self.cancel()
        with contextlib.suppress(
            ValueError
        ):  # "generator already executing": another thread is reading, the kill ends it
            self._events.close()


def _verdict(verdict: str, message: str) -> dict:
    return {"part": "verdict", "data": {"verdict": verdict, "detail": message, "findings": []}}


class Characteriser:
    def __init__(
        self,
        python: str | None = None,
        timeout: float = TIMEOUT_S,
        cache_size: int = CACHE_SIZE,
        store: ResultStore | None = None,
    ) -> None:
        self._store = store  # finished results as files: they outlive the server and the cache below
        self._python = python or os.environ.get("NESTML_PYTHON") or sys.executable
        self._timeout = timeout
        self._cache_size = cache_size
        self._cache: OrderedDict[str, dict] = OrderedDict()
        self._cache_lock = threading.Lock()
        self._run_lock = threading.Lock()  # one at a time: each keeps a CPU busy for seconds

    def stored(self, code: str, options: object = None) -> dict | None:
        """The result of an earlier run of this text with these settings, or None. It never starts a run."""
        ensure_checkable(code)
        key = result_key(code, parse_options(options))
        return self._cached(key) or self._from_store(key)

    def run(self, code: str, options: object = None) -> dict:
        """The whole result: the events of ``stream`` added up."""
        result = fresh()
        for event in self.stream(code, options):
            merge(result, event)
        return result

    def stream(self, code: str, options: object = None) -> RunStream:
        """The events of the characterisation as they come (a kept result is one ``full`` event). The text and the
        settings are checked now; ``cancel()`` on the result, from any thread, stops the run."""
        ensure_checkable(code)
        effective = parse_options(options)  # raises ValueError for a bad setting, before any process starts
        return RunStream(lambda state: self._stream(code, effective, state))

    def _stream(self, code: str, effective: dict, state: dict) -> Iterator[dict]:
        key = result_key(code, effective)
        hit = self._cached(key) or self._from_store(key)
        if hit is not None:
            yield {"part": "full", "data": hit}
            return
        while not self._run_lock.acquire(timeout=0.2):  # waiting for the run before this one: cancelling ends the wait
            if state.get("cancelled"):
                return
        try:
            hit = self._cached(key)  # another call may have finished the same one while this waited
            if hit is not None:
                yield {"part": "full", "data": hit}
                return
            started = time.monotonic()
            result = fresh()
            complete = False
            for event in self._events(code, effective, state):
                merge(result, event)
                if event.get("part") == "end":
                    complete = True
                    continue
                yield event
            if state.get("cancelled"):
                return  # nobody is listening: no time to report, nothing to keep
            took = {"duration_s": round(time.monotonic() - started, 1), "cached": False}
            merge(result, {"part": "meta", "data": took})
            yield {"part": "meta", "data": took}
        finally:
            self._run_lock.release()
        if complete and result["verdict"] in DETERMINISTIC and not state.get("cancelled"):
            self._keep(key, result)

    # -- internals ---------------------------------------------------------
    def _keep(self, key: str, result: dict) -> None:
        if self._cache_size > 0:
            with self._cache_lock:
                self._cache[key] = result
                while len(self._cache) > self._cache_size:
                    self._cache.popitem(last=False)
        if self._store is not None:
            self._store.put(key, result)

    def _cached(self, key: str) -> dict | None:
        with self._cache_lock:
            report = self._cache.get(key)
            if report is None:
                return None
            self._cache.move_to_end(key)
            return {**report, "cached": True}

    def _from_store(self, key: str) -> dict | None:
        """A result from a file, which also goes into the memory cache so the next look does not read the file."""
        found = self._store.get(key) if self._store is not None else None
        if found is None or found.get("verdict") not in DETERMINISTIC:
            return None
        with self._cache_lock:
            self._cache[key] = found
            while len(self._cache) > self._cache_size:
                self._cache.popitem(last=False)
        return {**found, "cached": True}

    def _events(self, code: str, options: dict, state: dict, retried: bool = False) -> Iterator[dict]:
        """The events of one worker process, and ``end`` when it finished by itself. Closing this stops the worker."""
        if state.get("cancelled"):
            return
        try:
            proc = subprocess.Popen(
                [self._python, "-m", "nestml_codium.model.characterise.worker"],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                start_new_session=True,
            )
        except OSError as exc:
            yield _verdict("internal", f"cannot start {self._python}: {exc}")
            return
        state["proc"] = proc  # so that cancel() can stop it from another thread
        errors: list[str] = []
        timed_out = threading.Event()

        def drain() -> None:  # a full stderr pipe would stop the worker
            for line in proc.stderr:  # type: ignore[union-attr]
                if line.strip():
                    errors.append(line.strip())
                    del errors[:-20]

        def expire() -> None:
            timed_out.set()
            _kill(proc)

        threading.Thread(target=drain, daemon=True).start()
        timer = threading.Timer(self._timeout, expire)
        timer.daemon = True
        timer.start()
        seen = 0  # events that are parts of the result
        try:
            assert proc.stdin is not None and proc.stdout is not None
            try:
                proc.stdin.write(json.dumps({"code": code, "options": options}))
                proc.stdin.close()
            except OSError:
                pass  # the worker is gone: its exit says why
            for line in proc.stdout:
                try:
                    event = json.loads(line)
                except ValueError:
                    continue  # not an event: whatever else got onto stdout
                if event.get("part") not in ("stage", None):
                    seen += 1
                yield event
            proc.wait()
            if timed_out.is_set():
                yield _verdict("timeout", f"the simulation did not finish within {self._timeout:.0f} s")
            elif proc.returncode is not None and proc.returncode < 0:  # a native crash, not the model
                if seen == 0 and not retried:
                    yield from self._events(code, options, state, retried=True)
                    return
                yield _verdict("internal", f"the simulation was killed by signal {-proc.returncode}")
            elif proc.returncode != 0:
                yield _verdict(
                    "internal", errors[-1] if errors else f"the simulation exited with status {proc.returncode}"
                )
            else:
                yield {"part": "end"}
        finally:
            timer.cancel()
            if proc.poll() is None:  # closed early, or an error: nobody wants the rest
                _kill(proc)
            proc.wait()
            for pipe in (proc.stdout, proc.stderr):
                if pipe is not None:
                    pipe.close()
