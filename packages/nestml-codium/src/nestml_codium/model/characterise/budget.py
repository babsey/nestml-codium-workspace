"""The time one figure may take: a long figure (the rate sweep, the f-I curve, the parameter screen) stops when its
budget is used up, keeps the points it has and says so, so the figures after it are still made. The whole run has its
own, longer limit (``runner.TIMEOUT_S``): this one is checked between the points of a figure, never inside a run."""

from __future__ import annotations

import time
from collections.abc import Callable


class Budget:
    """A stopwatch for one figure at a time: ``start`` it when the figure begins, ask ``over`` between its points."""

    def __init__(self, limit_s: float, clock: Callable[[], float] = time.monotonic) -> None:
        self.limit_s = limit_s
        self._clock = clock
        self._began = clock()

    def start(self) -> None:
        self._began = self._clock()

    @property
    def used(self) -> float:
        return self._clock() - self._began

    def over(self) -> bool:
        return self.used >= self.limit_s


def limit_event(part: str, budget: Budget, done: int, of: int) -> dict:
    """The event that says a figure was stopped by its budget after *done* of its *of* points."""
    return {"part": "limit", "data": {"part": part, "after_s": round(budget.used, 1), "done": done, "of": of}}
