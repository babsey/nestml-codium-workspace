"""Run the pynestml worker in a subprocess and return typed findings."""

from __future__ import annotations

import json
import os
import subprocess
import sys

from nestml_codium.core.findings import Finding
from nestml_codium.core.workspace import MAX_BYTES

TIMEOUT_S = 60


def ensure_checkable(code: str) -> None:
    if not isinstance(code, str):
        raise ValueError("code must be a string")
    if len(code.encode("utf-8")) > MAX_BYTES:
        raise ValueError(f"code exceeds {MAX_BYTES} bytes")


def check_code(code: str, python: str | None = None, timeout: float = TIMEOUT_S) -> list[Finding]:
    """One-shot check in a fresh process (~2 s). ``WarmValidator`` is the fast path; this is the reference."""
    ensure_checkable(code)
    exe = python or os.environ.get("NESTML_PYTHON") or sys.executable
    for attempt in range(2):  # a worker killed by a signal (a native crash at start-up) gets one fresh try
        try:
            proc = subprocess.run(
                [exe, "-m", "nestml_codium.model.validate.worker"],
                input=json.dumps({"code": code}),
                capture_output=True,
                text=True,
                timeout=timeout,
                check=False,
            )
        except subprocess.TimeoutExpired:
            return [Finding("error", "NML_TIMEOUT", f"validation timed out after {timeout:.0f}s")]
        if proc.returncode >= 0 or attempt == 1:
            break
    if proc.returncode < 0:
        return [Finding("error", "NML_INTERNAL", f"the validator was killed by signal {-proc.returncode}")]
    if proc.returncode != 0:
        tail = (proc.stderr or "").strip().splitlines()[-1:] or ["worker failed"]
        return [Finding("error", "NML_INTERNAL", tail[0])]
    try:
        items = json.loads(proc.stdout)["findings"]
    except (ValueError, KeyError):
        return [Finding("error", "NML_INTERNAL", "worker returned invalid output")]
    return [Finding(**i) for i in items]
