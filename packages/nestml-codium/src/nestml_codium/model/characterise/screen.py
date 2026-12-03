"""The parameter screen: one parameter of the model is changed over a range and one measure is made for each value.

The generated neuron keeps its parameters in ``P_``; a changed value is written there and the internal variables that
are worked out from the parameters are made again (``recompute_internal_variables``), as ``set_<name>`` does. The state
keeps the values it was made with (a changed ``E_L`` does not move the membrane potential the neuron starts from).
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

    def make(step: float) -> Any:
        neuron = model.make(step)
        setattr(neuron.P_, name, value)
        recompute = getattr(neuron, "recompute_internal_variables", None)
        if callable(recompute):
            recompute(step)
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


def screen_response(
    model: Model,
    opts: dict,
    primary: str,
    ports: list[str],
    current: dict | None,
    onset: float | None,
    budget: Budget | None = None,
) -> dict[str, Any]:
    """The measure for each value of the parameter. ``results`` holds None where the measure does not exist (no spike
    at all for the onset). A part that cannot be made says why in ``message`` and has no values."""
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
            else ("The model has no parameter to change.")
        )
        return out
    out["unit"] = model.units.get(name, "")
    if measure == "psp" and not ports:
        out["message"] = "The model has no spike input port: there is no synaptic response to measure."
        return out
    if measure in ("rate", "onset") and current is None:
        out["message"] = "The model has no current input: there is no rate or onset to measure."
        return out
    base = params[name]
    values = values_for(base, float(opts["screen_from"]), float(opts["screen_to"]), int(opts["screen_points"]))
    duration = float(opts["screen_duration"])
    held = opts["screen_current"]
    level = float(held) if held is not None else (_nice(1.5 * onset) if onset else 500.0)
    out.update(baseline=base, values=values, duration=duration, current=level if measure == "rate" else None)
    weight = psp_weight(model, opts, primary, ports[0]) if measure == "psp" else None
    out["port"] = ports[0] if measure == "psp" else None
    out["weight"] = weight
    if budget is not None:
        budget.start()
    for done, value in enumerate(values):
        if budget is not None and budget.over():
            out["incomplete"] = {"done": done, "of": len(values), "after_s": round(budget.used, 1)}
            out["values"] = values[:done]  # the values that were not made are not drawn
            break
        other = changed(model, name, value)
        if measure == "rate":
            trace = simulate(other, step, duration, current=current, drive=lambda t: level, record=[])
            out["results"].append(_sig(len(trace.spikes) / (duration / 1000.0)))
        elif measure == "psp":
            out["results"].append(_peak(other, step, primary, ports[0], float(weight)))
        else:
            guess = rheobase({**params, name: value})
            found = find_onset(other, step, current, guess)  # type: ignore[arg-type]
            out["results"].append(found["value"] if found else None)
    return out
