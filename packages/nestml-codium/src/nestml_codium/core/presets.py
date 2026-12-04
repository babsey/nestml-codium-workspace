"""Named sets of parameter values of a model, kept beside its versions: ``<root>/<id>/presets/<name>.json``.

A preset holds the values of the ``parameters`` block as they are written (``{"tau_m": "10 ms"}``); applying one is
the editor's work (it writes the values into the text, which is saved like any edit). Only a model that exists in the
workspace has presets: they go with its folder, also into the trash. A deleted preset is moved there too.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import tempfile
import time
import uuid
from pathlib import Path

from nestml_codium.core.workspace import TRASH, ConflictError, Workspace, validate_id

FOLDER = "presets"
NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 _.-]{0,39}$")
PARAMETER_RE = re.compile(r"^[A-Za-z_]\w{0,63}$")
MAX_PRESETS = 100
MAX_VALUES = 200
MAX_VALUE_CHARS = 200
FORBIDDEN = re.compile(r"[\n\r#@\x00]")  # a value goes into a line of code: no new line, comment or decorator


def _name(name: object) -> str:
    if not isinstance(name, str) or not NAME_RE.match(name.strip()):
        raise ValueError("a preset name has 1 to 40 letters, digits, spaces, '_', '.' or '-', and starts with one")
    return name.strip()


def _values(values: object) -> dict[str, str]:
    if not isinstance(values, dict) or not values:
        raise ValueError("a preset needs at least one parameter value")
    if len(values) > MAX_VALUES:
        raise ValueError(f"a preset holds at most {MAX_VALUES} values")
    out: dict[str, str] = {}
    for key, value in values.items():
        if not isinstance(key, str) or not PARAMETER_RE.match(key):
            raise ValueError(f"not a parameter name: {key!r}")
        if not isinstance(value, str) or not value.strip() or len(value) > MAX_VALUE_CHARS or FORBIDDEN.search(value):
            raise ValueError(f"{key}: not a value that can be written into the model")
        out[key] = value.strip()
    return out


class Presets:
    def __init__(self, workspace: Workspace) -> None:
        self.workspace = workspace

    def _folder(self, model_id: str) -> Path:
        if not self.workspace.versions(validate_id(model_id)):
            raise ValueError(f"unknown model: {model_id} (save it first)")
        return self.workspace.root / model_id / FOLDER

    def list(self, model_id: str) -> list[dict]:
        """The presets of a model by name (``[{"name", "values"}]``); a file that cannot be read is left out."""
        out = []
        for path in sorted(self._folder(model_id).glob("*.json"), key=lambda p: p.stem.lower()):
            try:
                values = _values(json.loads(path.read_text(encoding="utf-8"))["values"])
                out.append({"name": _name(path.stem), "values": values})
            except (OSError, ValueError, KeyError, TypeError):
                continue
        return out

    def save(self, model_id: str, name: object, values: object, overwrite: bool = False) -> dict:
        """Keep *values* under *name*: a ConflictError when there is one with that name and *overwrite* is not set."""
        folder, name, values = self._folder(model_id), _name(name), _values(values)
        path = folder / f"{name}.json"
        if path.exists() and not overwrite:
            raise ConflictError(f"there is a preset named {name!r} already", "")
        if not path.exists() and len(list(folder.glob("*.json"))) >= MAX_PRESETS:
            raise ValueError(f"a model has at most {MAX_PRESETS} presets")
        folder.mkdir(exist_ok=True)
        fd, tmp = tempfile.mkstemp(prefix=".part-", dir=folder)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                json.dump({"values": values}, handle, indent=2)
                handle.write("\n")
            os.replace(tmp, path)  # a reader sees the old or the new file, never half of one
        finally:
            Path(tmp).unlink(missing_ok=True)
        return {"name": name, "values": values}

    def delete(self, model_id: str, name: object) -> dict:
        """Move a preset to ``<root>/.trash/``, as deleted models and versions are."""
        folder, name = self._folder(model_id), _name(name)
        path = folder / f"{name}.json"
        if not path.is_file():
            raise ValueError(f"unknown preset: {name}")
        trash = self.workspace.root / TRASH / f"{time.strftime('%Y%m%d-%H%M%S')}-{uuid.uuid4().hex[:6]}"
        trash.mkdir(parents=True)
        shutil.move(str(path), str(trash / path.name))
        return {"name": name}
