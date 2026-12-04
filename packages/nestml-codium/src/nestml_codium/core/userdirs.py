"""Where the app keeps its data and its settings file (standard library only).

``$XDG_DATA_HOME`` (default ``~/.local/share``) holds the models, the library and the docs in ``nestml/``;
``$XDG_CONFIG_HOME`` (default ``~/.config``) holds the settings file in ``nestml/``. Nothing is created here: the
caller makes a folder when it first writes to it.
"""

from __future__ import annotations

import os
from pathlib import Path

APP = "nestml"


def _home() -> Path:
    return Path(os.environ.get("HOME") or Path.home())


def _base(variable: str, fallback: str, environ: dict | None = None) -> Path:
    env = os.environ if environ is None else environ
    value = env.get(variable)
    return Path(value) if value and os.path.isabs(value) else _home() / fallback


def data_dir(environ: dict | None = None) -> Path:
    """The models, the library and the docs of the app (``NESTML_*_DIR`` variables win, see ``settings``)."""
    return _base("XDG_DATA_HOME", ".local/share", environ) / APP


def config_dir(environ: dict | None = None) -> Path:
    """The folder of the settings file."""
    return _base("XDG_CONFIG_HOME", ".config", environ) / APP
