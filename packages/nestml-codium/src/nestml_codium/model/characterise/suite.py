"""All the experiments for one model, a part at a time (see ``events``), with what the plots need to label them.

``characterise_events`` makes the parts it is asked for and no others: the facts about the model (``meta``) and the
notes always, then, in this order, the synaptic response, the spike train, the rate sweep, the pulse response, the
response to a ramp, the response to noise and the
f-I curve.
"""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any

from nestml_codium.model.characterise.budget import Budget, limit_event
from nestml_codium.model.characterise.events import fresh, merge, notes_for
from nestml_codium.model.characterise.experiments import (
    Model,
    _nice,
    current_input,
    fi_plan,
    fi_points,
    noise_response,
    parameters,
    primary_variable,
    pulse_response,
    ramp_response,
    rheobase,
    state_names,
    synaptic_response,
)
from nestml_codium.model.characterise.mix import mix_response
from nestml_codium.model.characterise.onset import find_onset
from nestml_codium.model.characterise.options import PARTS, panel_options
from nestml_codium.model.characterise.screen import screen_response
from nestml_codium.model.characterise.train import (
    port_drives,
    port_effects,
    sweep_plan,
    sweep_points,
    train_runs,
)


def characterise_events(
    model: Model,
    opts: dict,
    parts: list[str] | None = None,
    resume: dict[str, Any] | None = None,
    panels: list[int] | None = None,
) -> Iterator[dict[str, Any]]:
    """The experiments as events: the facts and the notes, then the parts asked for (all of them by default).

    *resume* has what a sweep, a curve or a panel of the screen (``resume["screen"][index]``) had made when it was
    stopped (made with the same settings): those points come at once and only the rest is simulated. *panels* are the
    indexes of the panels of the screen to make (None: all of them)."""
    resume = resume or {}
    wanted = list(PARTS) if parts is None else [p for p in PARTS if p in parts]
    probe = model.make(float(opts["step"]))
    names = state_names(probe)
    primary = primary_variable(names)
    if primary is None:
        raise ValueError("the model has no state variable to record")
    params = parameters(probe)
    threshold = params.get("V_th")
    ports = list(probe.get_spiking_input_ports()) if hasattr(probe, "get_spiking_input_ports") else []
    current = current_input(model, probe)
    estimate = rheobase(params)
    meta = {
        "model": model.name,
        "step": float(opts["step"]),
        "primary": primary,
        "variables": [{"name": n, "unit": model.units.get(n, "")} for n in names],
        "threshold": threshold,
        "spike_ports": ports,
        "port_effects": port_effects(model, float(opts["step"]), primary, ports),
        "current": current,
        "estimate": estimate,
        "parameters": [{"name": n, "value": v, "unit": model.units.get(n, "")} for n, v in params.items()],
        "options": opts,
    }
    yield {"part": "meta", "data": meta}
    yield {"part": "notes", "data": notes_for(meta, opts)}
    budget = Budget(float(opts["part_budget"]))  # started again for each long figure
    drives: list[dict] | None = None  # the weights of the trains: the train and the sweep both take them

    def weights() -> list[dict]:
        nonlocal drives
        if drives is None:
            drives = port_drives(model, opts, primary, ports, threshold)
        return drives

    if "psp" in wanted:
        yield {"part": "psp", "data": synaptic_response(model, opts, primary, names, ports)}
    if "train" in wanted:
        yield {"part": "train", "data": train_runs(model, opts, names, weights())}
    if "mix" in wanted:
        yield {"part": "mix", "data": mix_response(model, opts, names, weights())}
    if "sweep" in wanted:
        plan = sweep_plan(opts, weights())
        yield {"part": "sweep_plan", "data": plan}
        budget.start()
        total = sum(len(p["rates"]) for p in plan["ports"])
        known = {
            (r["port"], x): o
            for r in resume.get("sweep") or []
            for x, o in zip(r["rates"], r["outputs"], strict=True)
            if o is not None
        }
        for done, point in enumerate(sweep_points(model, opts, plan, known), start=1):
            yield {"part": "sweep_point", "data": point}
            if done < total and budget.over():
                yield limit_event("sweep", budget, done, total)
                break
    found: dict[str, Any] | None | bool = False  # the onset, once looked for (None: there is none)

    def onset() -> float | None:
        nonlocal found
        if found is False:
            found = find_onset(model, float(opts["step"]), current, estimate) if current else None
        return found["value"] if found else None

    def with_current() -> Iterator[dict[str, Any]]:
        """The figures that inject a current: with no current input none of them comes, the notes say so."""
        assert current is not None
        if "pulse" in wanted:
            default_pulse = _nice(1.5 * onset()) if onset() else 500.0
            yield {"part": "pulse", "data": pulse_response(model, opts, names, current, default_pulse)}
        if "ramp" in wanted:
            default_ramp = _nice(2.0 * onset()) if onset() else 1000.0
            yield {"part": "ramp", "data": ramp_response(model, opts, names, current, default_ramp)}
        if "noise" in wanted:
            yield {"part": "noise", "data": noise_response(model, opts, names, current, onset())}
        if "fi" in wanted:
            start = onset()
            amplitudes, fine = fi_plan(opts, _nice(2.0 * start) if start else 1000.0, start)
            curve: dict[str, Any] = {"currents": amplitudes, "duration": float(opts["fi_duration"]), "fine": None}
            wants_fine = int(opts["fi_fine_before"]) + int(opts["fi_fine_after"]) > 0
            curve["no_onset"] = start is None and wants_fine  # the neuron did not fire with any current tried
            if fine:
                curve["fine"] = {"onset": start, "step": float(opts["fi_fine_step"]), "currents": fine}
            yield {"part": "fi_plan", "data": curve}
            budget.start()
            before = resume.get("fi") or {}
            known = {
                c: r for c, r in zip(before.get("currents", []), before.get("rates", []), strict=False) if r is not None
            }
            for done, (amplitude, rate) in enumerate(fi_points(model, opts, current, amplitudes, known), start=1):
                yield {"part": "fi_point", "data": {"current": amplitude, "rate": rate}}
                if done < len(amplitudes) and budget.over():
                    yield limit_event("fi", budget, done, len(amplitudes))
                    break

    if current is not None:
        yield from with_current()
    if "screen" in wanted:  # the last: the quick figures and the curve do not wait for it
        everyone = opts["screens"]
        for index in range(len(everyone)) if panels is None else panels:
            panel = panel_options(opts, everyone[index])
            needs_onset = str(panel["screen_measure"]) == "rate" and panel["screen_current"] is None
            yield {
                "part": "screen",
                "data": {
                    "index": index,
                    "panel": screen_response(
                        model,
                        panel,
                        primary,
                        ports,
                        current,
                        onset() if needs_onset else None,
                        budget,
                        (resume.get("screen") or {}).get(str(index)),  # JSON keys are text
                    ),
                },
            }


def characterise(model: Model, opts: dict, parts: list[str] | None = None) -> dict[str, Any]:
    """The experiments at once: the events added up."""
    result = fresh()
    for event in characterise_events(model, opts, parts):
        merge(result, event)
    return result
