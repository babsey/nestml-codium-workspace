"""Versioned model storage: ``<root>/<id>/<id>_v<N>.nestml``. Versions are never overwritten."""

from __future__ import annotations

import difflib
import os
import re
import uuid
from dataclasses import dataclass
from pathlib import Path

ID_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_]{0,63}$")
MAX_BYTES = 1_000_000
MAX_SAVE_ATTEMPTS = 1000  # a failed attempt means another writer got there first; this only stops runaways
_VERSION_RE = re.compile(r"_v(\d+)\.nestml$")


class ConflictError(ValueError):
    """The caller's base version is stale; ``diff`` shows what changed since."""

    def __init__(self, message: str, diff: str) -> None:
        super().__init__(message)
        self.diff = diff


@dataclass(frozen=True)
class SavedVersion:
    model_id: str
    version: int
    path: Path


def validate_id(model_id: str) -> str:
    if not isinstance(model_id, str) or not ID_RE.match(model_id):
        raise ValueError("model id must match [A-Za-z][A-Za-z0-9_]{0,63}")
    return model_id


def _check_code(code: str) -> None:
    if not isinstance(code, str):
        raise ValueError("code must be a string")
    if len(code.encode("utf-8")) > MAX_BYTES:
        raise ValueError(f"code exceeds {MAX_BYTES} bytes")


def _publish_exclusive(path: Path, code: str) -> None:
    """Create ``path`` with its complete content, or raise ``FileExistsError`` and change nothing.

    The text is written to a temporary file first and then hard-linked to the final name. A link is atomic and
    fails if the name exists, so readers never see an empty or partial version and nothing is overwritten.
    """
    tmp = path.parent / f".part-{uuid.uuid4().hex}"
    try:
        with tmp.open("x", encoding="utf-8") as fh:
            fh.write(code)
        os.link(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


class Workspace:
    def __init__(self, root: Path) -> None:
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)

    def _dir(self, model_id: str) -> Path:
        return self.root / validate_id(model_id)

    def list_models(self) -> list[dict]:
        out = []
        for d in sorted(p for p in self.root.iterdir() if p.is_dir() and ID_RE.match(p.name)):
            versions = self.versions(d.name)
            if versions:
                out.append({"id": d.name, "latest": versions[-1]})
        return out

    def versions(self, model_id: str) -> list[int]:
        d = self._dir(model_id)
        if not d.is_dir():
            return []
        found = []
        for f in d.glob(f"{model_id}_v*.nestml"):
            m = _VERSION_RE.search(f.name)
            if m:
                found.append(int(m.group(1)))
        return sorted(found)

    def read(self, model_id: str, version: int | None = None) -> tuple[int, str]:
        versions = self.versions(model_id)
        if not versions:
            raise ValueError(f"unknown model: {model_id}")
        n = versions[-1] if version is None else version
        if n not in versions:
            raise ValueError(f"unknown version {n} of {model_id}")
        return n, (self._dir(model_id) / f"{model_id}_v{n}.nestml").read_text(encoding="utf-8")

    def save(self, model_id: str, code: str, base_version: int | None = None) -> SavedVersion:
        """Store ``code`` as the next version. Safe against other processes saving the same model.

        With ``base_version`` (the version the caller edited from), a newer version is a ``ConflictError``.
        Without it, the code simply becomes the next free version.
        """
        _check_code(code)
        d = self._dir(model_id)
        d.mkdir(parents=True, exist_ok=True)
        versions = self.versions(model_id)
        n = (versions[-1] if versions else 0) + 1  # candidate version number
        for _ in range(MAX_SAVE_ATTEMPTS):
            if base_version is not None and base_version != n - 1:
                self._raise_conflict(model_id, base_version, code)
            path = d / f"{model_id}_v{n}.nestml"
            try:
                _publish_exclusive(path, code)
            except FileExistsError:
                n += 1  # another process took n after we looked, so n is proof the next one is the candidate
                continue
            return SavedVersion(model_id, n, path)
        raise ValueError(f"could not save {model_id}: too many concurrent saves, please try again")

    def _raise_conflict(self, model_id: str, base_version: int, code: str) -> None:
        latest, current = self.read(model_id)
        diff = "".join(difflib.unified_diff(current.splitlines(True), code.splitlines(True), f"v{latest}", "yours"))
        raise ConflictError(f"base v{base_version} is stale; latest is v{latest}", diff)

    def diff(self, model_id: str, a: int, b: int) -> str:
        _, ca = self.read(model_id, a)
        _, cb = self.read(model_id, b)
        return "".join(difflib.unified_diff(ca.splitlines(True), cb.splitlines(True), f"v{a}", f"v{b}"))
