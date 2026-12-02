"""Run the characterisation worker: one process per call (killed, with its process group, on timeout), one at a time,
finished results cached by the hash of the code and the options.

A result is the dict of ``worker.characterisation``; ``verdict`` ``timeout`` and ``internal`` are added here when the
process itself could not finish.
"""

from __future__ import annotations

import hashlib
import json
import os
import subprocess
import sys
import threading
import time
from collections import OrderedDict

from nestml_codium.model.characterise.options import parse_options
from nestml_codium.model.validate.checker import ensure_checkable
from nestml_codium.model.validate.generation import GenerationChecker

TIMEOUT_S = 150
CACHE_SIZE = 16
DETERMINISTIC = {"ok", "model_errors", "cannot_simulate"}  # the same code and options give the same result


def _failure(verdict: str, message: str) -> dict:
    return {"verdict": verdict, "detail": message, "findings": []}


class Characteriser:
    def __init__(self, python: str | None = None, timeout: float = TIMEOUT_S, cache_size: int = CACHE_SIZE) -> None:
        self._python = python or os.environ.get("NESTML_PYTHON") or sys.executable
        self._timeout = timeout
        self._cache_size = cache_size
        self._cache: OrderedDict[str, dict] = OrderedDict()
        self._cache_lock = threading.Lock()
        self._run_lock = threading.Lock()  # one at a time: each keeps a CPU busy for seconds

    def run(self, code: str, options: object = None) -> dict:
        ensure_checkable(code)
        effective = parse_options(options)  # raises ValueError for a bad setting, before any process starts
        key = hashlib.sha256((code + "\0" + json.dumps(effective, sort_keys=True)).encode("utf-8")).hexdigest()
        hit = self._cached(key)
        if hit is not None:
            return hit
        with self._run_lock:
            hit = self._cached(key)
            if hit is not None:
                return hit
            report = self._run(code, effective)
        if report["verdict"] in DETERMINISTIC and self._cache_size > 0:
            with self._cache_lock:
                self._cache[key] = report
                while len(self._cache) > self._cache_size:
                    self._cache.popitem(last=False)
        return report

    def _cached(self, key: str) -> dict | None:
        with self._cache_lock:
            report = self._cache.get(key)
            if report is None:
                return None
            self._cache.move_to_end(key)
            return {**report, "cached": True}

    def _run(self, code: str, options: dict, retried: bool = False) -> dict:
        started = time.monotonic()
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
            return self._finish(_failure("internal", f"cannot start {self._python}: {exc}"), started)
        try:
            out, err = proc.communicate(json.dumps({"code": code, "options": options}), timeout=self._timeout)
        except subprocess.TimeoutExpired:
            GenerationChecker._kill(proc)
            message = f"the simulation did not finish within {self._timeout:.0f} s"
            return self._finish(_failure("timeout", message), started)
        if proc.returncode is not None and proc.returncode < 0:  # a native crash, not the model
            if not retried:
                return self._run(code, options, retried=True)
            message = f"the simulation was killed by signal {-proc.returncode}"
            return self._finish(_failure("internal", message), started)
        if proc.returncode != 0:
            lines = [line for line in err.strip().splitlines() if line]
            return self._finish(
                _failure("internal", lines[-1] if lines else f"the simulation exited with status {proc.returncode}"),
                started,
            )
        try:
            report = json.loads(out)["characterisation"]
        except (ValueError, KeyError, TypeError):
            return self._finish(_failure("internal", "the simulation returned invalid output"), started)
        return self._finish(report, started)

    @staticmethod
    def _finish(report: dict, started: float) -> dict:
        report["duration_s"] = round(time.monotonic() - started, 1)
        report["cached"] = False
        return report
