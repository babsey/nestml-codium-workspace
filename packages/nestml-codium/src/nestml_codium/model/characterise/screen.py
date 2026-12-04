"""The parameter screen: one parameter of the model is changed over a range and one measure is made for each value.

A neuron for a changed value is made with that value from the start (``pinned.construct``), so the state it starts
from (``V_m = E_L``), the internal variables and the parameters worked out from others follow it, as in a model that
was generated with that value. A model without a ``build`` (a fake neuron) gets the value written into ``P_`` and the
internal variables made again; its state keeps the values it was made with.
"""

from __future__ import annotations

from typing import Any

from nestml_codium.model.characterise.budget import Budget
from nestml_codium.model.characterise.experiments import (
    TARGET_PSP,
    Model,
    _nice,
    _sig,
    parameters,
    rheobase,
    simulate,
)
from nestml_codium.model.characterise.onset import find_onset
from nestml_codium.model.characterise.pinned import write_parameters

MEASURES = ("rate", "psp", "onset")
PREFERRED = (
    "tau_m",
    "C_m",
    "g_L",
    "E_L",
    "V_th",
    "t_ref",
    "tau_syn_exc",
    "tau_syn",
)  # the first of these is the default
PSP_AT_MS = 10.0
PSP_TOTAL_MS = 100.0


def changed(model: Model, name: str, value: float) -> Model:
    """The same model with the parameter *name* set to *value* in every neuron it makes."""

    if model.build is not None:  # made with the value from the start: the state and what is worked out follow it
        build, pinned = model.build, {**model.pinned, name: value}
        return Model(
            make=lambda step: build(step, pinned),
            name=model.name,
            units=model.units,
            continuous=model.continuous,
            build=build,
            pinned=pinned,
        )

    def make(step: float) -> Any:
        neuron = model.make(step)
        write_parameters(neuron, {name: value}, step)
        return neuron

    return Model(make=make, name=model.name, units=model.units, continuous=model.continuous)


def choose_parameter(params: dict[str, float], wanted: str | None) -> str | None:
    """The parameter to screen: the one asked for (when the model has it), else the first of the usual ones, else the
    first parameter that is not zero."""
    if wanted:
        return wanted if wanted in params else None
    for name in PREFERRED:
        if name in params:
            return name
    return next((n for n, v in params.items() if v != 0), None)


def values_for(base: float, low: float, high: float, points: int) -> list[float]:
    """*points* values from ``low`` to ``high`` times the value of the model (times 1 when that is zero)."""
    scale = base if base != 0 else 1.0
    return sorted({_sig(scale * (low + (high - low) * k / (points - 1))) for k in range(points)})


def psp_weight(model: Model, opts: dict, primary: str, port: str) -> float:
    """The weight of the spike of the PSP measure: the one asked for, else the one that makes the response of the model
    peak near 1 (as in the synaptic response). It is the same for every value of the parameter."""
    if opts["weight"] is not None:
        return float(opts["weight"])
    step = float(opts["step"])
    series = simulate(model, step, PSP_TOTAL_MS, spikes=[(PSP_AT_MS, 1.0, port)], record=[primary]).series[primary]
    peak = max((abs(v - series[0]) for v in series), default=0.0)
    return min(max(_nice(TARGET_PSP / peak), 1e-3), 1e5) if 0 < peak < TARGET_PSP else 1.0


def _peak(model: Model, step: float, primary: str, port: str, weight: float) -> float:
    trace = simulate(model, step, PSP_TOTAL_MS, spikes=[(PSP_AT_MS, weight, port)], record=[primary])
    series = trace.series[primary]
    return _sig(max((abs(v - series[0]) for v in series), default=0.0))


def _second(model: Model, params: dict[str, float], first: str, wanted: object) -> tuple[str | None, str]:
    """The second parameter (None: there is none) and, when it cannot be used, why."""
    if wanted is None:
        return None, ""
    if wanted not in params:
        return None, f"The model has no parameter {wanted}."
    if wanted == first:
        return None, "The second parameter is the first one: choose another."
    return str(wanted), ""


def screen_response(
    model: Model,
    opts: dict,
    primary: str,
    ports: list[str],
    current: dict | None,
    onset: float | None,
    budget: Budget | None = None,
    resume: dict | None = None,
) -> dict[str, Any]:
    """The measure for each value of the parameter. ``results`` holds None where the measure does not exist (no spike
    at all for the onset). With a second parameter (``screen_param2``) the measure is made for every pair:
    ``grid[j][i]`` is the measure for ``values2[j]`` of the second and ``values[i]`` of the first, and ``results`` is
    empty. A part that cannot be made says why in ``message`` and has no values. A screen that was stopped (*resume*,
    made with the same settings) keeps the numbers it had: they are not made again."""
    step = float(opts["step"])
    measure = str(opts["screen_measure"])
    probe = model.make(step)
    params = parameters(probe)
    name = choose_parameter(params, opts["screen_param"])  # type: ignore[arg-type]
    out: dict[str, Any] = {"param": name, "measure": measure, "unit": None, "values": [], "results": [], "message": ""}
    if name is None:
        out["message"] = (
            f"The model has no parameter {opts['screen_param']}."
            if opts["screen_param"]
            else "The model has no parameter to change."
        )
        return out
    name2, why = _second(model, params, name, opts["screen_param2"])
    out["unit"] = model.units.get(name, "")
    if measure == "psp" and not ports:
        out["message"] = "The model has no spike input port: there is no synaptic response to measure."
        return out
    if measure in ("rate", "onset") and current is None:
        out["message"] = "The model has no current input: there is no rate or onset to measure."
        return out
    if why:
        out["message"] = why
        return out
    low, high = float(opts["screen_from"]), float(opts["screen_to"])
    values = values_for(params[name], low, high, int(opts["screen_points"]))
    values2 = values_for(params[name2], low, high, int(opts["screen_points2"])) if name2 else [None]
    duration = float(opts["screen_duration"])
    held = opts["screen_current"]
    level = float(held) if held is not None else (_nice(1.5 * onset) if onset else 500.0)
    weight = psp_weight(model, opts, primary, ports[0]) if measure == "psp" else None
    out.update(baseline=params[name], values=values, duration=duration, current=level if measure == "rate" else None)
    out.update(port=ports[0] if measure == "psp" else None, weight=weight)
    if name2:
        out.update(param2=name2, unit2=model.units.get(name2, ""), baseline2=params[name2], values2=values2, grid=[])
    memo = _known(resume)
    total, made = len(values) * len(values2), 0
    if budget is not None:
        budget.start()
    for second in values2:
        row: list[float | None] = []
        if name2:
            out["grid"].append(row)
        for value in values:
            key = (second, value)
            if key in memo:  # made before: no run, and no time of the budget
                (row if name2 else out["results"]).append(memo[key])
                made += 1
                continue
            if budget is not None and budget.over():
                out["incomplete"] = {"done": made, "of": total, "after_s": round(budget.used, 1)}
                if name2:
                    out["values2"] = values2[: len(out["grid"])]  # the rows that were not begun are not drawn
                else:
                    out["values"] = values[:made]  # the values that were not made are not drawn
                return out
            other = changed(model, name, value)
            if name2:
                other = changed(other, name2, float(second))
            guess = rheobase({**params, name: value, **({name2: second} if name2 else {})})
            result = _measure(other, measure, step, duration, current, level, primary, ports, weight, guess)
            (row if name2 else out["results"]).append(result)
            made += 1
    return out


def _known(resume: dict | None) -> dict[tuple[float | None, float], float | None]:
    """The numbers of a screen that was stopped, by ``(second value or None, value)``."""
    if not resume or not resume.get("values"):
        return {}
    values = resume["values"]
    if resume.get("grid") is not None:
        return {
            (second, values[i]): number
            for second, row in zip(resume.get("values2", []), resume["grid"], strict=False)
            for i, number in enumerate(row)
        }
    return {(None, value): number for value, number in zip(values, resume.get("results", []), strict=False)}


def _measure(
    model: Model,
    measure: str,
    step: float,
    duration: float,
    current: dict | None,
    level: float,
    primary: str,
    ports: list[str],
    weight: float | None,
    guess: float | None,
) -> float | None:
    """One number of one measure, for a model whose parameters are set."""
    if measure == "rate":
        trace = simulate(model, step, duration, current=current, drive=lambda t: level, record=[])
        return _sig(len(trace.spikes) / (duration / 1000.0))
    if measure == "psp":
        return _peak(model, step, primary, ports[0], float(weight or 1.0))
    found = find_onset(model, step, current, guess)  # type: ignore[arg-type]
    return found["value"] if found else None
