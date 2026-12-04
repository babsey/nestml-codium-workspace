"""Composition root shared by the stand-alone app and the MCP server."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from nestml_codium.core.workspace import Workspace
from nestml_codium.knowledge.models_fetch import Getter, http_get
from nestml_codium.workbench.core import WorkbenchCore
from nestml_codium.workbench.settings import Resolved

DEFAULT_PORT = 8766


def default_workspace_dir() -> Path:
    env = os.environ.get("NESTML_WORKSPACE_DIR")
    if env:
        return Path(env).expanduser()
    return Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local" / "share")) / "nestml" / "models"


@dataclass
class Parts:
    core: WorkbenchCore
    workspace: Workspace


def build_parts(
    workspace_dir: Path | None = None,
    python: str | None = None,
    library_dir: Path | None = None,
    getter: Getter = http_get,
    docs_dir: Path | None = None,
    settings: Resolved | None = None,
) -> Parts:
    workspace = Workspace(workspace_dir or default_workspace_dir())
    core = WorkbenchCore(workspace, python or os.environ.get("NESTML_PYTHON"), library_dir, getter, docs_dir, settings)
    return Parts(core=core, workspace=workspace)
