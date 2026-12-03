"""The events of a characterisation: it is made one part at a time, and each part is an event as soon as it is ready.

An event is ``{"part": name, "data": payload}``. ``merge`` puts it into the result that the events add up to, the same
result that one call of ``suite.characterise`` returns. The parts, in the order they come:

- ``stage``: what is going on (``generating``, ``simulating``): only for the person waiting, not part of the result;
- ``verdict``: the model cannot be simulated (``verdict``, ``detail``, ``findings``): the end;
- ``meta``: the facts about the model (variables, threshold, ports, current, options, ``verdict`` ``ok``);
- ``psp``, ``train``, ``pulse``: the figures that are quick;
- ``sweep_plan`` (the input rates of the sweep for each spike port, with the weight of its train) and a ``sweep_point``
  for each input rate (its output rate), a point at a time: ``sweep[i].outputs`` hold ``None`` for a rate not done yet;
- ``fi_plan`` (the currents of the curve) and then a ``fi_point`` for each current (its rate): the slow one, a point at
  a time, so the curve can be drawn while it grows. ``fi.rates`` hold ``None`` for a current not done yet;
- ``notes``: lines for the reader;
- ``full``: the whole result at once (a result that was kept in a file).
"""

from __future__ import annotations

from typing import Any


def fresh() -> dict[str, Any]:
    """The result before any part has come."""
    return {
        "verdict": "ok",
        "detail": None,
        "findings": [],
        "psp": [],
        "train": [],
        "sweep": [],
        "pulse": None,
        "fi": None,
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
    elif part in ("psp", "train", "pulse"):
        result[part] = data
    elif part == "notes":
        result["notes"].extend(data)
    elif part == "fi_plan":
        fine = data.get("fine")
        result["fi"] = {
            "currents": list(data["currents"]),
            "rates": [None] * len(data["currents"]),
            "duration": data["duration"],
            "fine": {**fine, "rates": [None] * len(fine["currents"])} if fine else None,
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
