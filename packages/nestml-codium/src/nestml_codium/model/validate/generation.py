"""The code-generation check: ask NESTML to generate code for a model, on demand.

Unlike ``WarmValidator`` this is not meant to run while typing: generating code takes seconds (median about 5 s over
the official NESTML models, worst case about 50 s). So each call starts its own process (killed, with its whole process
group, on timeout), only one runs at a time, and finished reports are cached by the hash of the code.

A report is a plain dict: ``{"target", "verdict", "findings", "detail", "duration_s", "cached"}``; ``python`` adds
``files``, the generated code of the model (``[{"name", "code"}]``), which a check leaves out. The verdict is
``generated``, ``model_errors`` or ``inconclusive`` (see ``generate_worker``), or ``timeout`` / ``internal`` when the
check itself could not finish. Only the first three describe the model.
"""

from __future__ import annotations

import hashlib
import json
import os
import signal
import subprocess
import sys
import threading
import time
from collections import OrderedDict

from nestml_codium.model.validate.checker import ensure_checkable
from nestml_codium.model.validate.generate_worker import TARGET

GENERATION_TIMEOUT_S = 180
CACHE_SIZE = 32
DETERMINISTIC = {"generated", "model_errors", "inconclusive"}  # the same code gives the same verdict: cacheable


def _failure(verdict: str, code: str, message: str) -> dict:
    finding = {"severity": "error", "code": code, "message": message}
    return {"target": TARGET, "verdict": verdict, "findings": [finding], "detail": message}


class GenerationChecker:
    def __init__(
        self, python: str | None = None, timeout: float = GENERATION_TIMEOUT_S, cache_size: int = CACHE_SIZE
    ) -> None:
        self._python = python or os.environ.get("NESTML_PYTHON") or sys.executable
        self._timeout = timeout
        self._cache_size = cache_size
        self._cache: OrderedDict[str, dict] = OrderedDict()
        self._cache_lock = threading.Lock()
        self._run_lock = threading.Lock()  # one generation at a time: each one keeps a CPU busy for seconds

    def check(self, code: str) -> dict:
        """The verdict of NESTML's code generation for this model (without the code it generated)."""
        return {k: v for k, v in self._report(code).items() if k != "files"}

    def python(self, code: str) -> dict:
        """The report with the Python code that NESTML generated for the model: ``files`` is ``[{"name", "code"}]``."""
        report = self._report(code)
        files = [{"name": name, "code": text} for name, text in (report.get("files") or {}).items()]
        return {**report, "files": files}

    def _report(self, code: str) -> dict:
        ensure_checkable(code)
        key = hashlib.sha256(code.encode("utf-8")).hexdigest()
        hit = self._cached(key)
        if hit is not None:
            return hit
        with self._run_lock:
            hit = self._cached(key)  # someone may have finished the same model while we waited for the lock
            if hit is not None:
                return hit
            report = self._run(code)
        if report["verdict"] in DETERMINISTIC and self._cache_size > 0:
            with self._cache_lock:
                self._cache[key] = report
                while len(self._cache) > self._cache_size:
                    self._cache.popitem(last=False)
        return report

    def cached_reports(self) -> int:
        with self._cache_lock:
            return len(self._cache)

    def status(self) -> dict:
        return {"target": TARGET, "timeout_s": self._timeout, "cached_reports": self.cached_reports()}

    # -- internals ---------------------------------------------------------
    def _cached(self, key: str) -> dict | None:
        with self._cache_lock:
            report = self._cache.get(key)
            if report is None:
                return None
            self._cache.move_to_end(key)
            return {**report, "cached": True}

    def _run(self, code: str, retried: bool = False) -> dict:
        started = time.monotonic()
        try:
            proc = subprocess.Popen(
                [self._python, "-m", "nestml_codium.model.validate.generate_worker"],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                start_new_session=True,  # its own process group, so a timeout can stop anything it started
            )
        except OSError as exc:
            return self._finish(_failure("internal", "NML_INTERNAL", f"cannot start {self._python}: {exc}"), started)
        try:
            out, err = proc.communicate(json.dumps({"code": code}), timeout=self._timeout)
        except subprocess.TimeoutExpired:
            self._kill(proc)
            message = f"code generation did not finish within {self._timeout:.0f} s"
            return self._finish(_failure("timeout", "NML_TIMEOUT", message), started)
        if proc.returncode is not None and proc.returncode < 0:  # killed by a signal: a native crash, not the model
            if not retried:
                return self._run(code, retried=True)
            message = f"the generator was killed by signal {-proc.returncode}"
            return self._finish(_failure("internal", "NML_INTERNAL", message), started)
        if proc.returncode != 0:
            lines = [line for line in err.strip().splitlines() if line]
            message = lines[-1] if lines else f"the generator exited with status {proc.returncode}"
            return self._finish(_failure("internal", "NML_INTERNAL", message), started)
        try:
            report = json.loads(out)["generation"]
        except (ValueError, KeyError, TypeError):
            return self._finish(_failure("internal", "NML_INTERNAL", "the generator returned invalid output"), started)
        return self._finish(report, started)

    @staticmethod
    def _finish(report: dict, started: float) -> dict:
        report["duration_s"] = round(time.monotonic() - started, 1)
        report["cached"] = False
        return report

    @staticmethod
    def _kill(proc: subprocess.Popen) -> None:
        try:
            os.killpg(proc.pid, signal.SIGKILL)  # the whole group (POSIX); falls back to the process itself
        except (AttributeError, ProcessLookupError, PermissionError, OSError):
            proc.kill()
        proc.communicate()  # reap it and close the pipes
