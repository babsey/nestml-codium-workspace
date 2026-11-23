"""A long-lived pynestml worker: pay the ~1.3 s import once, then answer each check in about half a second.

``check_code`` (one fresh process per check, ~2 s) stays as the reference implementation. This class keeps one
worker process running ``validate.worker --serve`` and talks to it with one JSON line per request and reply.

Safety rules: one request at a time; a hard timeout that kills the worker; any crash, timeout or pynestml
exception discards the worker so the next check starts clean; the worker is recycled after many requests; it
exits by itself when this process ends (its stdin closes).
"""

from __future__ import annotations

import collections
import contextlib
import hashlib
import json
import os
import queue
import subprocess
import sys
import threading
import weakref
from collections import OrderedDict

from nestml_codium.core.findings import Finding
from nestml_codium.model.validate.checker import ensure_checkable

START_TIMEOUT_S = 120
REQUEST_TIMEOUT_S = 60
MAX_REQUESTS_PER_WORKER = 500
CACHE_SIZE = 128


class _StartFailed(Exception):
    pass


class _Worker:
    """One running ``worker --serve`` process plus threads that drain its stdout and stderr."""

    def __init__(self, python: str) -> None:
        self.requests = 0
        self.lines: queue.Queue[str | None] = queue.Queue()  # stdout lines; None marks end of stream
        self.stderr_tail: collections.deque[str] = collections.deque(maxlen=20)
        self.proc = subprocess.Popen(
            [python, "-m", "nestml_codium.model.validate.worker", "--serve"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
        )
        threading.Thread(target=self._pump_stdout, daemon=True).start()
        threading.Thread(target=self._pump_stderr, daemon=True).start()

    def _pump_stdout(self) -> None:
        for line in self.proc.stdout:  # type: ignore[union-attr]
            self.lines.put(line)
        self.lines.put(None)

    def _pump_stderr(self) -> None:  # drained so a chatty worker can never block on a full pipe
        for line in self.proc.stderr:  # type: ignore[union-attr]
            self.stderr_tail.append(line.rstrip())

    def alive(self) -> bool:
        return self.proc.poll() is None

    def send(self, payload: dict) -> None:
        self.proc.stdin.write(json.dumps(payload) + "\n")  # type: ignore[union-attr]
        self.proc.stdin.flush()  # type: ignore[union-attr]

    def read(self, timeout: float) -> str | None:
        """Next stdout line, ``None`` if the worker ended, ``queue.Empty`` if nothing arrived in time."""
        return self.lines.get(timeout=timeout)

    def last_error(self) -> str:
        return next((line for line in reversed(self.stderr_tail) if line), "")

    def stop(self, wait: float = 2) -> None:
        with contextlib.suppress(OSError):
            self.proc.stdin.close()  # type: ignore[union-attr]  # a polite stop: the worker exits at end of input
        try:
            self.proc.wait(timeout=wait)
        except subprocess.TimeoutExpired:
            self.proc.kill()
            self.proc.wait()


class _Holder:
    """Owns the current worker. Separate from WarmValidator so a finalizer can stop it without keeping it alive."""

    def __init__(self) -> None:
        self.worker: _Worker | None = None

    def stop(self, wait: float = 2) -> None:
        worker, self.worker = self.worker, None
        if worker is not None:
            worker.stop(wait)


class WarmValidator:
    def __init__(
        self,
        python: str | None = None,
        timeout: float = REQUEST_TIMEOUT_S,
        max_requests: int = MAX_REQUESTS_PER_WORKER,
        cache_size: int = CACHE_SIZE,
    ) -> None:
        self._python = python or os.environ.get("NESTML_PYTHON") or sys.executable
        self._timeout = timeout
        self._max_requests = max_requests
        self._cache_size = cache_size
        self._cache: OrderedDict[str, tuple[Finding, ...]] = OrderedDict()
        self._cache_lock = threading.Lock()
        self._lock = threading.Lock()  # one request at a time, and guards the worker
        self._holder = _Holder()
        weakref.finalize(self, self._holder.stop)  # also runs at interpreter exit

    # -- public ------------------------------------------------------------
    def check(self, code: str) -> list[Finding]:
        ensure_checkable(code)
        key = hashlib.sha256(code.encode("utf-8")).hexdigest()
        with self._cache_lock:
            hit = self._cache.get(key)
            if hit is not None:
                self._cache.move_to_end(key)
                return list(hit)
        findings, cacheable = self._ask(code)
        if cacheable and self._cache_size > 0:
            with self._cache_lock:
                self._cache[key] = tuple(findings)
                while len(self._cache) > self._cache_size:
                    self._cache.popitem(last=False)
        return findings

    def warm_up(self) -> None:
        """Start the worker in the background so the first real check does not pay for the import."""
        threading.Thread(target=self._warm, name="nestml-validator-warmup", daemon=True).start()

    def close(self) -> None:
        with self._lock:
            self._holder.stop()

    def status(self) -> dict:
        """A snapshot for diagnostics (best effort: it does not wait for a check that is running)."""
        worker = self._holder.worker
        with self._cache_lock:
            cached = len(self._cache)
        return {
            "python": self._python,
            "running": worker is not None and worker.alive(),
            "requests": worker.requests if worker is not None else 0,
            "cached_results": cached,
            "timeout_s": self._timeout,
        }

    # -- internals ---------------------------------------------------------
    def _warm(self) -> None:
        with self._lock, contextlib.suppress(_StartFailed):  # a failure is reported to the next real check
            self._worker_ready()

    def _worker_ready(self) -> _Worker:
        worker = self._holder.worker
        if worker is not None and worker.alive():
            return worker
        self._holder.stop()
        try:
            worker = _Worker(self._python)
        except OSError as exc:
            raise _StartFailed(f"cannot start the validator ({self._python}): {exc}") from exc
        try:
            line = worker.read(START_TIMEOUT_S)
        except queue.Empty:
            worker.proc.kill()
            raise _StartFailed("the validator did not start in time") from None
        if line is None or '"ready"' not in line:
            detail = worker.last_error() or "it exited immediately"
            worker.proc.kill()
            raise _StartFailed(f"the validator failed to start: {detail}")
        self._holder.worker = worker
        return worker

    def _ask(self, code: str) -> tuple[list[Finding], bool]:
        """Return ``(findings, cacheable)``. Failures become findings and are never cached."""
        with self._lock:
            problem = "the validator stopped unexpectedly"
            for _ in range(2):  # a worker that died while idle gets one fresh start
                try:
                    worker = self._worker_ready()
                    worker.send({"code": code})
                    worker.requests += 1
                    line = worker.read(self._timeout)
                except _StartFailed as exc:
                    return [Finding("error", "NML_INTERNAL", str(exc))], False
                except queue.Empty:
                    self._holder.stop(wait=0)  # it ignored us for the whole timeout: kill, do not wait politely
                    return [Finding("error", "NML_TIMEOUT", f"validation timed out after {self._timeout:.0f}s")], False
                except (OSError, ValueError):  # broken pipe: the worker is gone
                    problem = worker.last_error() or problem
                    self._holder.stop()
                    continue
                if line is None:
                    problem = worker.last_error() or problem
                    self._holder.stop()
                    continue
                try:
                    reply = json.loads(line)
                except ValueError:
                    self._holder.stop()
                    return [Finding("error", "NML_INTERNAL", "the validator returned invalid output")], False
                if "error" in reply:  # pynestml raised: its global state may be damaged, so start over next time
                    self._holder.stop()
                    return [Finding("error", "NML_INTERNAL", reply["error"])], False
                if worker.requests >= self._max_requests:
                    self._holder.stop()  # recycle: bounds memory growth in a long-running editor
                return [Finding(**item) for item in reply["findings"]], True
            return [Finding("error", "NML_INTERNAL", problem)], False
