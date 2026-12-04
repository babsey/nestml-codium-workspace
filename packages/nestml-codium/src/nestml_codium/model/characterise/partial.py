"""A long figure that was stopped half way: what it had made is kept, and the next run goes on from it.

The sweep, the f-I curve and the parameter screen are made point by point. When a run ends with one of them begun and
not whole (its time limit, Stop, a stream that was closed, the limit of the run), its points are kept under the name
``partial_<part>`` and the settings of the part, so they are only ever given to a run with the same settings."""

from __future__ import annotations

from typing import Any

from nestml_codium.model.characterise.events import part_done

PARTIAL = "partial_"  # the name of a stopped figure's points, under the settings of the figure
LONG_PARTS = ("sweep", "fi")  # the figures that can be stopped half way and go on (a panel of the screen: below)
SCREEN_PANEL = "screen_panel"  # one panel of the parameter screen: kept, and stopped, on its own


def begun(part: str, data: Any) -> bool:
    """Whether a figure has at least one point made."""
    if part == "sweep":
        return any(x is not None for run in data or [] for x in run["outputs"])
    return bool(data) and any(x is not None for x in data["rates"])


def partials(result: dict[str, Any], parts: list[str], seen: set[str]) -> dict[str, Any]:
    """The figures among *parts* that were begun and are not whole, with what they have."""
    return {
        p: result[p] for p in parts if p in LONG_PARTS and not part_done(result, p, seen) and begun(p, result.get(p))
    }


def unfinished_panels(result: dict[str, Any]) -> dict[int, dict[str, Any]]:
    """The panels of the parameter screen that were stopped by their time limit with some values made, by index."""
    return {
        index: panel
        for index, panel in enumerate(result.get("screen") or [])
        if panel and panel.get("incomplete") and panel.get("values")
    }
