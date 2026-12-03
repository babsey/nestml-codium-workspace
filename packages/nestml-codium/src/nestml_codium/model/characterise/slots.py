"""Who may run a worker now: at most *workers* at once, and never two for the same model text.

Each run keeps a CPU busy for seconds, so only a few go at once. Two runs of one text would both write the generated
code that the text's folder holds (a new version is put in place whole, and the old one is removed first), so they
take turns; runs of different texts go side by side.
"""

from __future__ import annotations

import threading
from collections.abc import Callable

POLL_S = 0.2  # how often a run that waits looks whether it was cancelled


class Slots:
    def __init__(self, workers: int = 1) -> None:
        self._slots = threading.BoundedSemaphore(max(1, workers))
        self._guard = threading.Lock()
        self._texts: dict[str, list] = {}  # key -> [lock, runs that hold or wait for it]
        self._active = 0

    def acquire(self, key: str, cancelled: Callable[[], bool]) -> bool:
        """Wait for the text's turn and a free slot; False when *cancelled* says so while waiting (nothing is held)."""
        with self._guard:
            entry = self._texts.setdefault(key, [threading.Lock(), 0])
            entry[1] += 1
        got_text = got_slot = False
        try:
            while not got_text:
                if entry[0].acquire(timeout=POLL_S):
                    got_text = True
                elif cancelled():
                    return False
            while not got_slot:
                if self._slots.acquire(timeout=POLL_S):
                    got_slot = True
                elif cancelled():
                    return False
            with self._guard:
                self._active += 1
            return True
        finally:
            if not got_slot:  # not running: give back what was taken, and the place in the line
                if got_text:
                    entry[0].release()
                self._forget(key)

    def release(self, key: str) -> None:
        with self._guard:
            self._active -= 1
            entry = self._texts[key]
        self._slots.release()
        entry[0].release()
        self._forget(key)

    def _forget(self, key: str) -> None:
        with self._guard:
            entry = self._texts.get(key)
            if entry is not None:
                entry[1] -= 1
                if entry[1] <= 0:
                    del self._texts[key]

    @property
    def idle(self) -> bool:
        """Whether no run holds a slot (the generated code of no model is in use)."""
        with self._guard:
            return self._active == 0
