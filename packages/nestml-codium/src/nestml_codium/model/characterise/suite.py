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
from nestml_codium.model.characterise.train import sweep_plan, sweep_points, train_response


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
    train = train_response(model, opts, primary, names, ports, params.get("V_th"))
    yield {"part": "train", "data": train}
    if current is not None:
        default_pulse = _nice(1.5 * estimate) if estimate else 500.0
        yield {"part": "pulse", "data": pulse_response(model, opts, names, current, default_pulse)}
        if estimate is None and int(opts["fi_fine_before"]) + int(opts["fi_fine_after"]) > 0:
            notes.append("The current at which the neuron starts to fire is not known: no fine steps near it.")
    for run in train:
        if run.get("effect") == "inhibitory":
            notes.append(
                f"The inhibitory port {run['port']} is not in the rate sweep: its spikes cannot make the neuron fire."
            )
    yield {"part": "notes", "data": notes}  # the pulse and the f-I curve will not come, when there is no current
    plan = sweep_plan(opts, train)  # the same weights as the trains; the output rate for each input rate
    yield {"part": "sweep_plan", "data": plan}
    for point in sweep_points(model, opts, plan):
        yield {"part": "sweep_point", "data": point}
    if current is None:
        return
    amplitudes, fine = fi_plan(opts, _nice(2.0 * estimate) if estimate else 1000.0, estimate)
    curve: dict[str, Any] = {"currents": amplitudes, "duration": float(opts["fi_duration"]), "fine": None}
    if fine:
        curve["fine"] = {"onset": estimate, "step": float(opts["fi_fine_step"]), "currents": fine}
    yield {"part": "fi_plan", "data": curve}
    for amplitude, rate in fi_points(model, opts, current, amplitudes):
        yield {"part": "fi_point", "data": {"current": amplitude, "rate": rate}}


def characterise(model: Model, opts: dict) -> dict[str, Any]:
    """All the experiments at once: the events added up."""
    result = fresh()
    for event in characterise_events(model, opts):
        merge(result, event)
    return result
