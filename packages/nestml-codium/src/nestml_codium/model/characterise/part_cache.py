"""The parts of a characterisation that were made before: in memory (the newest few) and, when there is a store, in
files. A part is kept under a key made of the model text, the part and the settings that part depends on, and a file
also under the version of NESTML and the engine number (split from ``runner.py``)."""

from __future__ import annotations

import threading
from collections import OrderedDict
from collections.abc import Callable
from typing import Any

from nestml_codium.model.characterise.options import part_options
from nestml_codium.model.characterise.partial import PARTIAL
from nestml_codium.model.characterise.store import ResultStore, part_key
from nestml_codium.model.characterise.version import ENGINE


class PartCache:
    def __init__(self, store: ResultStore | None, version: Callable[[], str], size: int) -> None:
        self._store = store  # finished parts as files: they outlive the server and the memory below
        self._version = version  # the version of NESTML, asked only when there is a store
        self._size = size
        self._memory: OrderedDict[str, dict] = OrderedDict()
        self._lock = threading.Lock()

    def key(self, part: str, code: str, effective: dict) -> str:
        options = {} if part == "verdict" else part_options(part.removeprefix(PARTIAL), effective)
        if self._store is not None:  # what is kept in files outlives the server, and NESTML may have changed since
            options = {**options, "nestml": self._version(), "engine": ENGINE}
        return part_key(code, part, options)

    def lookup(self, part: str, code: str, effective: dict) -> Any:
        """A part that was made before (memory, then the files), or None."""
        key = self.key(part, code, effective)
        with self._lock:
            if key in self._memory:
                self._memory.move_to_end(key)
                return self._memory[key]["data"]
        found = self._store.get(key) if self._store is not None else None
        if found is None or found.get("part") != part or "data" not in found:
            return None
        self._remember(key, found)
        return found["data"]

    def keep(self, part: str, code: str, effective: dict, data: Any) -> None:
        key = self.key(part, code, effective)
        record = {"part": part, "data": data}
        self._remember(key, record)
        if self._store is not None:
            self._store.put(key, record)

    def _remember(self, key: str, record: dict) -> None:
        with self._lock:
            self._memory[key] = record
            while len(self._memory) > self._size:
                self._memory.popitem(last=False)
