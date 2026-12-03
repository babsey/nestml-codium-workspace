"""All the experiments for one model, a part at a time (see ``events``), with what the plots need to label them."""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any

from nestml_codium.model.characterise.events import fresh, merge
from nestml_codium.model.characterise.experiments import (
    Model,
    _nice,
    current_input,
    fi_plan,
    fi_points,
    parameters,
    primary_variable,
    pulse_response,
    rheobase,
    state_names,
    synaptic_response,
)
from nestml_codium.model.characterise.train import train_response


def characterise_events(model: Model, opts: dict) -> Iterator[dict[str, Any]]:
    """The experiments as events: the quick figures first, then the f-I curve, one current after the other."""
    probe = model.make(float(opts["step"]))
    names = state_names(probe)
    primary = primary_variable(names)
    if primary is None:
        raise ValueError("the model has no state variable to record")
    params = parameters(probe)
    ports = list(probe.get_spiking_input_ports()) if hasattr(probe, "get_spiking_input_ports") else []
    current = current_input(model, probe)
    estimate = rheobase(params)
    notes: list[str] = []
    if not ports:
        notes.append("The model has no spike input port: there is no synaptic response or spike train.")
    if current is None:
        notes.append("The model has no current input (a continuous input port, or the parameter I_e).")
    yield {
        "part": "meta",
        "data": {
            "model": model.name,
            "step": float(opts["step"]),
            "primary": primary,
            "variables": [{"name": n, "unit": model.units.get(n, "")} for n in names],
            "threshold": params.get("V_th"),
            "spike_ports": ports,
            "current": current,
            "options": opts,
        },
    }
    yield {"part": "psp", "data": synaptic_response(model, opts, primary, names, ports)}
    yield {"part": "train", "data": train_response(model, opts, primary, names, ports, params.get("V_th"))}
    if current is None:
        yield {"part": "notes", "data": notes}
        return
    default_pulse = _nice(1.5 * estimate) if estimate else 500.0
    yield {"part": "pulse", "data": pulse_response(model, opts, names, current, default_pulse)}
    if estimate is None and int(opts["fi_fine_before"]) + int(opts["fi_fine_after"]) > 0:
        notes.append("The current at which the neuron starts to fire is not known: no fine steps near it.")
    yield {"part": "notes", "data": notes}
    amplitudes, fine = fi_plan(opts, _nice(2.0 * estimate) if estimate else 1000.0, estimate)
    plan: dict[str, Any] = {"currents": amplitudes, "duration": float(opts["fi_duration"]), "fine": None}
    if fine:
        plan["fine"] = {"onset": estimate, "step": float(opts["fi_fine_step"]), "currents": fine}
    yield {"part": "fi_plan", "data": plan}
    for amplitude, rate in fi_points(model, opts, current, amplitudes):
        yield {"part": "fi_point", "data": {"current": amplitude, "rate": rate}}


def characterise(model: Model, opts: dict) -> dict[str, Any]:
    """All the experiments at once: the events added up."""
    result = fresh()
    for event in characterise_events(model, opts):
        merge(result, event)
    return result
