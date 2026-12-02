"""The finished characterisations as files, so that switching between models draws the charts again at once.

One JSON file per result, named by the hash of the model text and the settings (``<sha256>.json``): the same text and
settings always give the same result, so a file never needs updating and a changed model simply has another name. Files
are written whole and moved into place (a reader never sees half a file), a file that does not parse is ignored, and the
oldest are removed when there are more than *limit*: a result is about a hundred kilobytes.
"""

from __future__ import annotations

import contextlib
import hashlib
import json
import os
import re
import tempfile
from pathlib import Path

LIMIT = 100
KEY_RE = re.compile(r"^[0-9a-f]{64}$")


def result_key(code: str, options: dict) -> str:
    return hashlib.sha256((code + "\0" + json.dumps(options, sort_keys=True)).encode("utf-8")).hexdigest()


class ResultStore:
    def __init__(self, directory: Path, limit: int = LIMIT) -> None:
        self.directory = Path(directory)
        self.limit = limit

    def _path(self, key: str) -> Path:
        if not KEY_RE.match(key):  # a key is a hash: never a path
            raise ValueError("bad key")
        return self.directory / f"{key}.json"

    def get(self, key: str) -> dict | None:
        try:
            data = json.loads(self._path(key).read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None
        return data if isinstance(data, dict) else None

    def put(self, key: str, result: dict) -> None:
        path = self._path(key)
        try:
            self.directory.mkdir(parents=True, exist_ok=True)
            fd, tmp = tempfile.mkstemp(dir=self.directory, prefix=".part-", suffix=".json")
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                json.dump(result, handle, separators=(",", ":"))
            os.replace(tmp, path)
        except OSError:
            return  # a result that cannot be kept is still a result: the run does not fail for it
        self._prune()

    def _prune(self) -> None:
        files = sorted(
            (p for p in self.directory.glob("*.json") if KEY_RE.match(p.stem)), key=lambda p: p.stat().st_mtime
        )
        for old in files[: max(0, len(files) - self.limit)]:
            with contextlib.suppress(OSError):
                old.unlink()

    def count(self) -> int:
        return sum(1 for p in self.directory.glob("*.json") if KEY_RE.match(p.stem)) if self.directory.is_dir() else 0
