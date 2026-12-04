"""The events of a characterisation: it is made one part at a time, and each part is an event as soon as it is ready.

An event is ``{"part": name, "data": payload}``. ``merge`` puts it into the result that the events add up to, the same
result that one call of ``suite.characterise`` returns. The parts, in the order they come:

- ``stage``: what is going on (``generating``, ``simulating``): only for the person waiting, not part of the result;
- ``verdict``: the model cannot be simulated (``verdict``, ``detail``, ``findings``): the end;
- ``meta``: the facts about the model (variables, threshold, ports and whether each excites or inhibits, the current
  input, the current at which it starts to fire, the settings, ``verdict`` ``ok``);
- ``psp``, ``train``, ``mix``, ``pulse``, ``ramp``, ``noise``, ``screen``: the figures that are quick (the screen of a
  parameter is one event; it follows the f-I curve, so the curve is not kept waiting);
- ``sweep_plan`` (the input rates of the sweep for each spike port, with the weight of its train) and a ``sweep_point``
  for each input rate (its output rate), a point at a time: ``sweep[i].outputs`` hold ``None`` for a rate not done yet;
- ``fi_plan`` (the currents of the curve) and then a ``fi_point`` for each current (its rate): the slow one, a point at
  a time, so the curve can be drawn while it grows. ``fi.rates`` hold ``None`` for a current not done yet;
- ``limit``: a long figure was stopped by its time budget (``part``, ``after_s``, ``done``, ``of``); the figure keeps
  the points it has and is not kept in a file (``part_done`` is false for it), so a later run makes it again;
- ``notes``: lines for the reader (they follow from the facts and the settings, so they come right after ``meta``);
- ``full``: the whole result at once (a result that was kept in a file).
A part can be asked for alone (``parts`` of a request): the events of the others do not come, and a listener that keeps
the result it has replaces just that part.
"""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any


def fresh() -> dict[str, Any]:
    """The result before any part has come."""
    return {
        "verdict": "ok",
        "detail": None,
        "findings": [],
        "psp": [],
        "train": [],
        "mix": None,
        "sweep": [],
        "pulse": None,
        "ramp": None,
        "noise": None,
        "fi": None,
        "screen": [],  # the panels of the parameter screen, in order (None: not made yet)
        "limits": {},
        "notes": [],
    }


def _fine_rates(fi: dict) -> None:
    """The rates of the fine segment, from those of the whole curve."""
    fine = fi.get("fine")
    if fine:
        by = dict(zip(fi["currents"], fi["rates"], strict=True))
        fine["rates"] = [by.get(c) for c in fine["currents"]]


def merge(result: dict[str, Any], event: dict[str, Any]) -> dict[str, Any]:
    """Add an event to the result (in place) and return it."""
    part, data = event["part"], event.get("data")
    if part in ("verdict", "meta"):
        result.update(data)
    elif part in ("psp", "train", "mix", "pulse", "ramp", "noise"):
        result[part] = data
    elif part == "screen":  # one panel of the parameter screen: {index, panel}
        panels = result["screen"]
        panels.extend([None] * (data["index"] + 1 - len(panels)))
        panels[data["index"]] = data["panel"]
    elif part == "limit":
        result["limits"][data["part"]] = {k: v for k, v in data.items() if k != "part"}
    elif part == "notes":
        result["notes"] = list(data)  # derived from the facts and the settings: the last word is the whole list
    elif part == "fi_plan":
        fine = data.get("fine")
        result["fi"] = {
            "currents": list(data["currents"]),
            "rates": [None] * len(data["currents"]),
            "duration": data["duration"],
            "fine": {**fine, "rates": [None] * len(fine["currents"])} if fine else None,
            "no_onset": bool(data.get("no_onset")),
        }
    elif part == "sweep_plan":
        result["sweep"] = [
            {
                "port": p["port"],
                "weight": p["weight"],
                "duration": data["duration"],
                "rates": list(p["rates"]),
                "outputs": [None] * len(p["rates"]),
            }
            for p in data["ports"]
        ]
    elif part == "sweep_point":
        run = next(r for r in result["sweep"] if r["port"] == data["port"])
        run["outputs"][run["rates"].index(data["rate"])] = data["out"]
    elif part == "fi_point":
        fi = result["fi"]
        fi["rates"][fi["currents"].index(data["current"])] = data["rate"]
        _fine_rates(fi)
    elif part == "full":
        result.clear()
        result.update(data)
    return result  # a stage: nothing to add


def notes_for(meta: dict[str, Any], opts: dict[str, Any]) -> list[str]:
    """The notes for the reader: what the model lacks, and what is left out (from the facts and the settings)."""
    notes: list[str] = []
    if not meta.get("spike_ports"):
        notes.append("The model has no spike input port: there is no synaptic response or spike train.")
    current = meta.get("current")
    if current is None:
        notes.append("The model has no current input (a continuous input port, or the parameter I_e).")
    # the current at which the neuron starts to fire is found by runs: the f-I curve says when it was not
    for item in meta.get("port_effects") or []:
        if item["effect"] == "inhibitory":
            notes.append(
                f"The inhibitory port {item['port']} is not in the rate sweep: its spikes cannot make the neuron fire."
            )
    return notes


def events_of(part: str, data: Any) -> Iterator[dict[str, Any]]:
    """The events that make up a part, from the part as it is kept (a part that was made before, shown again)."""
    if part in ("psp", "train", "mix", "pulse", "ramp", "noise"):
        if data is not None:
            yield {"part": part, "data": data}
    elif part == "screen":  # the panels as they are kept: a list, a panel that was not made is None
        for index, panel in enumerate(data or []):
            if panel is not None:
                yield {"part": "screen", "data": {"index": index, "panel": panel}}
    elif part == "sweep":
        duration = data[0]["duration"] if data else 0.0
        plan = {"duration": duration, "ports": [{k: s[k] for k in ("port", "weight", "rates")} for s in data]}
        yield {"part": "sweep_plan", "data": plan}
        for run in data:
            for rate, out in zip(run["rates"], run["outputs"], strict=True):
                yield {"part": "sweep_point", "data": {"port": run["port"], "rate": rate, "out": out}}
    elif part == "fi" and data is not None:
        fine = data.get("fine")
        plan = {
            "currents": data["currents"],
            "duration": data["duration"],
            "fine": {k: fine[k] for k in ("onset", "step", "currents")} if fine else None,
            "no_onset": bool(data.get("no_onset")),
        }
        yield {"part": "fi_plan", "data": plan}
        for current, rate in zip(data["currents"], data["rates"], strict=True):
            yield {"part": "fi_point", "data": {"current": current, "rate": rate}}


def part_done(result: dict[str, Any], part: str, seen: set[str]) -> bool:
    """Whether a part is all there: its event has come (``seen`` has the names of the events that did), and for a curve
    every point of it."""
    if part == "screen":
        panels = result["screen"]
        wanted = len(result.get("options", {}).get("screens") or [None])
        return part in seen and len(panels) == wanted and all(p is not None and not p.get("incomplete") for p in panels)
    if part in ("psp", "train", "mix", "pulse", "ramp", "noise"):
        return part in seen
    if part == "sweep":
        return "sweep_plan" in seen and all(x is not None for run in result["sweep"] for x in run["outputs"])
    if part == "fi":
        return "fi_plan" in seen and all(x is not None for x in result["fi"]["rates"])
    return False
