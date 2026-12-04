"""The app's settings: where its files are, which interpreter runs NESTML, and the port.

Each value comes from the first of: the command line, an environment variable, the settings file (``settings.json`` in
the user's config folder), a default. ``sources`` says which one it was, so the settings dialog can show it. The app
reads the file and the page may change only the port and the folders (``settings_edit``): the interpreter
(``nestml_python``) names a program, so a web page must never set it; the user edits the file by hand. A bad file or
value is reported in ``problems`` and ignored; it never stops the app.
"""

from __future__ import annotations

import json
import os
from dataclasses import dataclass, field
from pathlib import Path

from nestml_codium.core import userdirs

FILE_NAME = "settings.json"
DEFAULT_PORT = 8766
ENV = {
    "nestml_python": "NESTML_PYTHON",
    "workspace": "NESTML_WORKSPACE_DIR",
    "library_dir": "NESTML_LIBRARY_DIR",
    "docs_dir": "NESTML_DOCS_DIR",
}
TEXT_KEYS = ("nestml_python", "workspace", "library_dir", "docs_dir")
KNOWN = (*TEXT_KEYS, "port")


@dataclass
class Resolved:
    values: dict
    sources: dict  # key -> "command line" | "environment" | "settings file" | "default"
    problems: list[str] = field(default_factory=list)
    file: Path | None = None
    file_found: bool = False

    def locations(self) -> dict:
        """What the settings dialog shows: each place with where it came from, the port, and the file."""

        def place(key: str) -> dict:
            return {"path": str(self.values[key]), "source": self.sources[key]}

        return {
            "workspace": place("workspace"),
            "library": place("library_dir"),
            "docs": place("docs_dir"),
            "port": {"value": self.values["port"], "source": self.sources["port"]},
            "engine": {"python": self.values["nestml_python"], "source": self.sources["nestml_python"]},
            # asked now, not at the start: a Save from the dialog makes the file
            "settings_file": {"path": str(self.file), "found": bool(self.file and self.file.is_file())},
            "problems": self.problems,
        }


def _clean(raw: object, problems: list[str]) -> dict:
    """The usable entries of a settings file; the rest is reported."""
    if not isinstance(raw, dict):
        problems.append("the settings file must hold a JSON object")
        return {}
    out: dict = {}
    for key, value in raw.items():
        if key in TEXT_KEYS and isinstance(value, str) and value.strip():
            out[key] = value.strip()
        elif key == "port" and isinstance(value, int) and not isinstance(value, bool):
            if 1024 <= value <= 65535:
                out[key] = value
            else:
                problems.append("port must be between 1024 and 65535")
        elif key in KNOWN:
            problems.append(f"{key}: not a usable value, ignored")
        else:
            problems.append(f"{key}: unknown setting, ignored")
    return out


def read_file(path: Path) -> tuple[dict, list[str], bool]:
    """(entries, problems, found); a missing file is normal."""
    try:
        text = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        return {}, [], False
    except OSError as exc:
        return {}, [f"the settings file cannot be read: {exc.strerror or exc}"], True
    try:
        raw = json.loads(text)
    except ValueError:
        return {}, ["the settings file is not valid JSON"], True
    problems: list[str] = []
    return _clean(raw, problems), problems, True


def resolve(cli: dict, environ: dict | None = None, file: Path | None = None) -> Resolved:
    """``cli`` holds the options that were given (None or missing: not given)."""
    env = os.environ if environ is None else environ
    path = file or userdirs.config_dir(env) / FILE_NAME
    stored, problems, found = read_file(path)
    data = userdirs.data_dir(env)
    defaults: dict = {
        "workspace": str(data / "models"),
        "library_dir": str(data / "library"),
        "docs_dir": None,  # beside the library folder, unless it is named: filled in below
        "port": DEFAULT_PORT,
        "nestml_python": None,  # the interpreter that runs this app
    }
    values: dict = {}
    sources: dict = {}
    for key, default in defaults.items():
        given = cli.get(key)
        from_env = env.get(ENV[key]) if key in ENV else None
        if given is not None:
            values[key], sources[key] = given, "command line"
        elif from_env:
            values[key], sources[key] = from_env, "environment"
        elif key in stored:
            values[key], sources[key] = stored[key], "settings file"
        else:
            values[key], sources[key] = default, "default"
    if values["docs_dir"] is None:  # as the library folder's neighbour, like `default_docs_dir`
        values["docs_dir"] = str(Path(values["library_dir"]).expanduser().parent / "docs")
    return Resolved(values, sources, problems, path, found)
