"""A description of the running setup, for an agent (or a person) to read before it starts working."""

from __future__ import annotations

import importlib.metadata
import importlib.util
import platform
import subprocess
import sys
from collections import Counter
from typing import TYPE_CHECKING

from nestml_codium.core.workspace import MAX_BYTES
from nestml_codium.library.fetch import list_library

if TYPE_CHECKING:
    from nestml_codium.workbench.core import WorkbenchCore

PROBE_TIMEOUT_S = 15
_PROBE = (
    "import importlib.metadata as m, importlib.util as u\n"
    "assert u.find_spec('pynestml'), 'pynestml cannot be imported'\n"
    # the validator runs `python -m nestml_codium.validate.worker` in that interpreter, so it needs this package too
    "assert u.find_spec('nestml_codium'), 'nestml_codium cannot be imported (the validator runs from it)'\n"
    "print(m.version('NESTML'))\n"
)


def probe_nestml(python: str) -> dict:
    """Can the validator run in ``python``, and which NESTML version does it have there?

    ``ready`` means both ``pynestml`` and ``nestml_codium`` can be imported by that interpreter.
    """
    if python == sys.executable:  # the common case: no subprocess needed
        try:
            if importlib.util.find_spec("pynestml") is None:
                return {"version": None, "ready": False, "problem": "pynestml cannot be imported"}
            return {"version": importlib.metadata.version("NESTML"), "ready": True, "problem": None}
        except importlib.metadata.PackageNotFoundError:
            return {"version": None, "ready": False, "problem": "NESTML is not installed in this interpreter"}
    try:
        proc = subprocess.run(
            [python, "-c", _PROBE], capture_output=True, text=True, timeout=PROBE_TIMEOUT_S, check=False
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        return {"version": None, "ready": False, "problem": f"cannot run {python}: {exc}"}
    if proc.returncode != 0:
        lines = [line for line in proc.stderr.strip().splitlines() if line]
        return {"version": None, "ready": False, "problem": lines[-1] if lines else f"{python} exited with an error"}
    return {"version": proc.stdout.strip() or None, "ready": True, "problem": None}


def _own_version() -> str | None:
    try:
        return importlib.metadata.version("nestml-codium")
    except importlib.metadata.PackageNotFoundError:
        return None


def describe(core: WorkbenchCore) -> dict:
    status = core.validator.status()
    library = list_library(core.library_dir)
    return {
        "nestml": probe_nestml(status["python"]) | {"python": status["python"]},
        "server": {"nestml_codium": _own_version(), "python": platform.python_version()},
        "workspace": {"dir": str(core.workspace.root), "models": len(core.workspace.list_models())},
        "library": {
            "dir": str(core.library_dir),
            "total": len(library),
            "by_kind": dict(sorted(Counter(item["kind"] for item in library).items())),
        },
        "validator": {
            "running": status["running"],
            "checks_since_start": status["requests"],
            "cached_results": status["cached_results"],
            "timeout_s": status["timeout_s"],
        },
        "limits": {"max_code_bytes": MAX_BYTES},
    }
