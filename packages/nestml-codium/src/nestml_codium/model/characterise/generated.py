"""The code that NESTML generates for a model text, kept in a folder for each text so that a run of one figure does not
wait for NESTML again; only the folders of the models used last are kept (split from ``runner.py``)."""

from __future__ import annotations

import contextlib
import hashlib
import os
import shutil
from pathlib import Path

KEPT = 8  # models whose generated code is kept


def text_key(code: str) -> str:
    """The name of a model text: its folder here, and the key of its place in the slots."""
    return hashlib.sha256(code.encode("utf-8")).hexdigest()[:32]


class GeneratedCode:
    def __init__(self, directory: Path | None, kept: int = KEPT) -> None:
        self._directory = Path(directory) if directory else None
        self._kept = kept

    def folder(self, code: str) -> Path | None:
        return None if self._directory is None else self._directory / text_key(code)

    def touch(self, code: str) -> None:
        """Mark the generated code of this text as used now: the models used last are the ones that are kept."""
        folder = self.folder(code)
        if folder is not None:
            with contextlib.suppress(OSError):
                os.utime(folder)

    def prune(self) -> None:
        """Keep the generated code of the models used last."""
        if self._directory is None or not self._directory.is_dir():
            return
        dirs = sorted((d for d in self._directory.iterdir() if d.is_dir()), key=lambda d: d.stat().st_mtime)
        for old in dirs[: max(0, len(dirs) - self._kept)]:
            shutil.rmtree(old, ignore_errors=True)
