"""What the page may change in the settings file: the port and the three folders, nothing else.

`nestml_python` names a program, so a web page (or anything that holds its token) must never set it: it is refused
here and is edited by hand. The
folders are paths from the client, so each one is checked: absolute (or `~/...`), no `..`, under
the user's home, no hidden folder on the way (the app's own data folder excepted), an existing
folder or one whose parent exists, never a file. A change only takes effect at the next start,
and it never touches a key it was not asked about. The file is replaced atomically with mode 0600;
a file that is not valid JSON is left alone and the save is refused.
"""

import json
import os
import tempfile
import threading
from pathlib import Path

from nestml_codium.core import userdirs
from nestml_codium.workbench import settings

EDITABLE = ("port", "workspace", "library_dir", "docs_dir")
FOLDERS = ("workspace", "library_dir", "docs_dir")
MAX_PATH_CHARS = 4096
_lock = threading.Lock()


def _folder(value: object, home: Path, environ: dict | None) -> str:
    if not isinstance(value, str) or not value.strip() or "\x00" in value:
        raise ValueError("a folder must be a non-empty path")
    text = value.strip()
    if len(text) > MAX_PATH_CHARS:
        raise ValueError("the path is too long")
    if text == "~" or text.startswith("~/"):
        text = str(home / text[2:])
    path = Path(text)
    if not path.is_absolute():
        raise ValueError(f"{value!r}: give an absolute path (or one that starts with ~/)")
    if ".." in path.parts:
        raise ValueError(f"{value!r}: no '..' in a path")
    resolved = path.resolve()
    root = home.resolve()
    if not resolved.is_relative_to(root) or resolved == root:
        raise ValueError(f"{value!r}: the folder must be inside your home folder ({root})")
    own = userdirs.data_dir(environ).resolve()
    inside = resolved.relative_to(own).parts if resolved.is_relative_to(own) else ()
    below = inside or resolved.relative_to(root).parts
    if any(part.startswith(".") for part in below):
        raise ValueError(f"{value!r}: a hidden folder is not allowed")
    if resolved.exists():
        if not resolved.is_dir():
            raise ValueError(f"{value!r} exists and is not a folder")
    elif not resolved.parent.is_dir():
        raise ValueError(f"{value!r}: the parent folder does not exist")
    return str(resolved)


def _port(value: object) -> int:
    if isinstance(value, bool) or not isinstance(value, (int, str)):
        raise ValueError("the port must be a number")
    try:
        port = int(value)
    except ValueError:
        raise ValueError("the port must be a number") from None
    if not 1024 <= port <= 65535:
        raise ValueError("the port must be between 1024 and 65535")
    return port


def clean(changes: object, home: Path | None = None, environ: dict | None = None) -> dict:
    """The validated changes: a key to its new value, or to None (back to the default)."""
    if not isinstance(changes, dict) or not changes:
        raise ValueError("send an object with at least one setting")
    home = home or Path(os.environ.get("HOME") or Path.home())
    out: dict = {}
    for key, value in changes.items():
        if key not in EDITABLE:
            hint = " (edit the settings file by hand)" if key in settings.ENV else ""
            raise ValueError(f"{key!r} cannot be changed here{hint}")
        if value is None or (isinstance(value, str) and not value.strip()):
            out[key] = None
        elif key == "port":
            out[key] = _port(value)
        else:
            out[key] = _folder(value, home, environ)
    return out


def save(path: Path, changes: object, home: Path | None = None, environ: dict | None = None) -> dict:
    """Apply `changes` to the file at `path`; return what the file holds afterwards."""
    wanted = clean(changes, home, environ)
    with _lock:
        try:
            text = path.read_text(encoding="utf-8")
        except FileNotFoundError:
            stored: dict = {}
        except OSError as exc:
            raise ValueError(f"the settings file cannot be read: {exc.strerror or exc}") from exc
        else:
            try:
                stored = json.loads(text)
            except ValueError:
                raise ValueError("the settings file is not valid JSON: fix or remove it first") from None
            if not isinstance(stored, dict):
                raise ValueError("the settings file must hold a JSON object: fix it first")
        for key, value in wanted.items():
            if value is None:
                stored.pop(key, None)
            else:
                stored[key] = value
        path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        fd, name = tempfile.mkstemp(prefix=".settings-", dir=path.parent)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                json.dump(stored, handle, indent=2)
                handle.write("\n")
            os.chmod(name, 0o600)
            os.replace(name, path)
        except OSError as exc:
            Path(name).unlink(missing_ok=True)
            raise ValueError(f"the settings file cannot be written: {exc.strerror or exc}") from exc
    return stored
