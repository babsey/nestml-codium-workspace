"""All the experiments for one model, with what the plots need to label them."""

from __future__ import annotations

from typing import Any

from nestml_codium.model.characterise.experiments import (
    Model,
    _nice,
    current_input,
    fi_curve,
    parameters,
    primary_variable,
    pulse_response,
    rheobase,
    state_names,
    synaptic_response,
)
from nestml_codium.model.characterise.train import train_response


def characterise(model: Model, opts: dict) -> dict:
    """All the experiments, with what the plots need to label them."""
    probe = model.make(float(opts["step"]))
    names = state_names(probe)
    primary = primary_variable(names)
    if primary is None:
        raise ValueError("the model has no state variable to record")
    params = parameters(probe)
    ports = list(probe.get_spiking_input_ports()) if hasattr(probe, "get_spiking_input_ports") else []
    current = current_input(model, probe)
    estimate = rheobase(params)
    result: dict[str, Any] = {
        "model": model.name,
        "step": float(opts["step"]),
        "primary": primary,
        "variables": [{"name": n, "unit": model.units.get(n, "")} for n in names],
        "threshold": params.get("V_th"),
        "spike_ports": ports,
        "current": current,
        "options": opts,
        "psp": synaptic_response(model, opts, primary, names, ports),
        "train": train_response(model, opts, primary, names, ports, params.get("V_th")),
        "pulse": None,
        "fi": None,
        "notes": [],
    }
    if not ports:
        result["notes"].append("The model has no spike input port: there is no synaptic response.")
    if current is None:
        result["notes"].append("The model has no current input (a continuous input port, or the parameter I_e).")
        return result
    default_pulse = _nice(1.5 * estimate) if estimate else 500.0
    default_top = _nice(2.0 * estimate) if estimate else 1000.0
    result["pulse"] = pulse_response(model, opts, names, current, default_pulse)
    result["fi"] = fi_curve(model, opts, current, default_top, estimate)
    if estimate is None and int(opts["fi_fine_before"]) + int(opts["fi_fine_after"]) > 0:
        result["notes"].append("The current at which the neuron starts to fire is not known: no fine steps near it.")
    return result
