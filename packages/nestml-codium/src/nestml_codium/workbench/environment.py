"""A description of the running setup, for an agent (or a person) to read before it starts working."""

from __future__ import annotations

import importlib.metadata
import importlib.util
import platform
import re
import subprocess
import sys
from collections import Counter
from typing import TYPE_CHECKING

from nestml_codium.core.workspace import MAX_BYTES
from nestml_codium.knowledge.models_fetch import list_library

if TYPE_CHECKING:
    from nestml_codium.workbench.core import WorkbenchCore

MIN_NESTML = (9, 0)  # the supported floor; a test keeps it equal to the NESTML requirement in pyproject.toml
_VERSION_RE = re.compile(r"^(\d+)\.(\d+)")
PROBE_TIMEOUT_S = 15
_PROBE = (
    "import importlib.metadata as m, importlib.util as u\n"
    "assert u.find_spec('pynestml'), 'pynestml cannot be imported'\n"
    # the validator runs `python -m nestml_codium.model.validate.worker` in that interpreter: it needs this package
    "assert u.find_spec('nestml_codium'), 'nestml_codium cannot be imported (the validator runs from it)'\n"
    "print(m.version('NESTML'))\n"
)


def check_supported(found: str | None) -> tuple[bool | None, str | None]:
    """Is this NESTML version at least ``MIN_NESTML``? Returns ``(supported, warning)``.

    ``supported`` is ``None`` (unknown) when there is no version or it cannot be read: unknown is not unsupported.
    Pre-releases such as ``9.1.0rc1`` count by their major and minor number.
    """
    if not found:
        return None, None
    match = _VERSION_RE.match(found)
    if match is None:
        return None, f"cannot read the NESTML version {found!r}"
    if (int(match[1]), int(match[2])) >= MIN_NESTML:
        return True, None
    floor = ".".join(map(str, MIN_NESTML))
    return False, (
        f"NESTML {found} is older than the supported {floor}. The validator may still run, but models differ between "
        f"NESTML 8 and 9, so a clean check does not mean NESTML can generate code for the model."
    )


def _result(found: str | None, ready: bool, problem: str | None) -> dict:
    supported, warning = check_supported(found) if ready else (None, None)
    return {"version": found, "ready": ready, "problem": problem, "supported": supported, "warning": warning}


def probe_nestml(python: str) -> dict:
    """Can the validator run in ``python``, and which NESTML version does it have there?

    ``ready`` means both ``pynestml`` and ``nestml_codium`` can be imported by that interpreter. ``supported`` says
    whether its NESTML is new enough (``warning`` explains if not); it does not affect ``ready``.
    """
    if python == sys.executable:  # the common case: no subprocess needed
        try:
            if importlib.util.find_spec("pynestml") is None:
                return _result(None, False, "pynestml cannot be imported")
            return _result(importlib.metadata.version("NESTML"), True, None)
        except importlib.metadata.PackageNotFoundError:
            return _result(None, False, "NESTML is not installed in this interpreter")
    try:
        proc = subprocess.run(
            [python, "-c", _PROBE], capture_output=True, text=True, timeout=PROBE_TIMEOUT_S, check=False
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        return _result(None, False, f"cannot run {python}: {exc}")
    if proc.returncode != 0:
        lines = [line for line in proc.stderr.strip().splitlines() if line]
        return _result(None, False, lines[-1] if lines else f"{python} exited with an error")
    return _result(proc.stdout.strip() or None, True, None)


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
        "generation": core.generation.status(),
        "limits": {"max_code_bytes": MAX_BYTES},
    }
