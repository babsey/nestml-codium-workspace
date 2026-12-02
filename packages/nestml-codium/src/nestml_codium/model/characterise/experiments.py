"""The three experiments of the NESTML model pages, run on the neuron that NESTML generated.

They need only what the generated Python class offers, so a small fake class tests them without NESTML:

- ``S_`` and ``P_``: objects whose attributes are the state variables and the parameters (in the order of the model);
- ``B_``: the input buffers, where a continuous input port is an attribute;
- ``step(t, dt)``, ``handle(t, weight, port)``, ``get_spiking_input_ports()`` and ``emit_spike`` (set by the caller).

All times are in ms, as in NESTML's Python target. A current is in the unit of its port, usually pA.
"""

from __future__ import annotations

import math
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

MAX_POINTS = 4000  # per trace: a longer run is thinned, the plot cannot show more
ROUND = 6  # significant digits kept in the traces
TARGET_PSP = 1.0  # the response peak the automatic weight aims at (in the unit of the primary variable)


@dataclass
class Model:
    """What is known about the generated neuron: how to make one, and the units that its code only has in comments."""

    make: Callable[[float], Any]  # a new neuron for a time step
    name: str = "model"
    units: dict[str, str] = field(default_factory=dict)  # variable or parameter -> unit
    continuous: list[tuple[str, str]] = field(default_factory=list)  # (port, unit) of the continuous inputs


@dataclass
class Trace:
    t: list[float]
    series: dict[str, list[float]]
    spikes: list[float]


def _sig(x: float) -> float:
    return float(f"{x:.{ROUND}g}") if math.isfinite(x) else 0.0


def _stride(steps: int) -> int:
    return max(1, math.ceil(steps / MAX_POINTS))


def _numbers(obj: Any) -> dict[str, float]:
    attrs = vars(obj) if hasattr(obj, "__dict__") else {}
    return {n: v for n, v in attrs.items() if isinstance(v, int | float) and not n.startswith("_")}


def _own(name: str) -> bool:
    """A variable of the model, not one the solver or the kernels add: those carry ``__X__`` or end in ``__d``."""
    return not name.startswith("_") and "__X__" not in name and not name.endswith("__d")


def state_names(neuron: Any) -> list[str]:
    """The state variables of the model, in the order of its code.

    A model that NESTML solves analytically keeps them as attributes of ``S_``; one that needs a numerical solver keeps
    them in an array (``S_.ode_state``), and some keep both kinds. The getters list them all in the order of the code:
    every ``get_<name>`` of a variable that is in one of the two places and is neither a parameter nor an internal.
    A class without getters is taken as it is: the attributes of ``S_``.
    """
    attrs = {n for n in _numbers(neuron.S_) if _own(n)}
    index = getattr(neuron.S_, "ode_state_variable_name_to_index", {})
    # in the order they are defined in the class (dir() would sort them): that is the order of the code
    getters = list(
        dict.fromkeys(
            m[4:]
            for cls in reversed(type(neuron).__mro__)
            for m in vars(cls)
            if m.startswith("get_") and callable(getattr(cls, m))
        )
    )
    if not getters:
        return [n for n in _numbers(neuron.S_) if _own(n)]
    skip = set(_numbers(neuron.P_)) | set(_numbers(getattr(neuron, "V_", None)))
    found = [n for n in getters if (n in index or n in attrs) and n not in skip and _own(n)]
    return found + [n for n in _numbers(neuron.S_) if _own(n) and n not in found]  # whatever has no getter


def read_state(neuron: Any, name: str) -> float:
    """The value of a state variable, wherever the generated class keeps it."""
    value = getattr(neuron.S_, name, None)
    return float(value if isinstance(value, int | float) else getattr(neuron, f"get_{name}")())


def parameters(neuron: Any) -> dict[str, float]:
    return {n: float(v) for n, v in vars(neuron.P_).items() if isinstance(v, int | float)}


def primary_variable(names: list[str]) -> str | None:
    return "V_m" if "V_m" in names else (names[0] if names else None)


def current_input(model: Model, neuron: Any) -> dict | None:
    """Where a current goes into the neuron: a continuous input port (where a generator connects), else I_e."""
    for port, unit in model.continuous:
        if hasattr(neuron.B_, port):
            return {"name": port, "unit": unit or "pA", "via": "port"}
    if "I_e" in parameters(neuron):
        return {"name": "I_e", "unit": model.units.get("I_e", "pA"), "via": "parameter"}
    return None


def _apply_current(neuron: Any, current: dict, value: float) -> None:
    setattr(neuron.B_ if current["via"] == "port" else neuron.P_, current["name"], value)


def simulate(
    model: Model,
    step: float,
    total: float,
    *,
    spikes: list[tuple[float, float, str]] = (),  # (time, weight, port)
    current: dict | None = None,
    drive: Callable[[float], float] | None = None,
    record: list[str] | None = None,
) -> Trace:
    """One run: spikes arrive at their time, the current follows *drive(t)*, the state variables are recorded."""
    neuron = model.make(step)
    out: list[float] = []
    neuron.emit_spike = lambda origin: out.append(float(origin))
    names = record if record is not None else state_names(neuron)
    steps = max(1, round(total / step))
    stride = _stride(steps)
    pending = sorted(spikes)
    nxt = 0
    t_axis: list[float] = []
    series: dict[str, list[float]] = {n: [] for n in names}
    for i in range(steps):
        t = i * step
        if current is not None and drive is not None:
            _apply_current(neuron, current, drive(t))
        while nxt < len(pending) and pending[nxt][0] < t + step - 1e-9:
            ts, weight, port = pending[nxt]
            neuron.handle(ts, weight, port)
            nxt += 1
        if i % stride == 0:
            t_axis.append(_sig(t))
            for n in names:
                series[n].append(_sig(read_state(neuron, n)))
        neuron.step(t, step)
    return Trace(t_axis, series, [_sig(s) for s in out])


def _nice(x: float) -> float:
    """x with two significant digits."""
    return float(f"{x:.2g}")


def rheobase(params: dict[str, float]) -> float | None:
    """The current at which a leaky integrate-and-fire neuron starts to fire, if the parameters are those of one:
    ``(V_th - E_L) * g_L`` with a leak conductance, or ``(V_th - E_L) * C_m / tau_m`` with a membrane time constant."""
    try:
        gap = params["V_th"] - params["E_L"]
    except KeyError:
        return None
    if "g_L" in params:
        value = gap * params["g_L"]  # mV * nS = pA
    elif "C_m" in params and params.get("tau_m"):
        value = gap * params["C_m"] / params["tau_m"]  # mV * pF / ms = pA
    else:
        return None
    return value if math.isfinite(value) and value > 0 else None


def synaptic_response(model: Model, opts: dict, primary: str, names: list[str], ports: list[str]) -> list[dict]:
    """One spike on each spike port: the response, for each of them. The weight is chosen so that it peaks near 1."""
    step = float(opts["step"])
    at, total = 10.0, 100.0
    out = []
    for port in ports:
        weight = opts["weight"]
        if weight is None:
            probe = simulate(model, step, total, spikes=[(at, 1.0, port)], record=[primary])
            base = probe.series[primary][0]
            peak = max((abs(v - base) for v in probe.series[primary]), default=0.0)
            weight = _nice(TARGET_PSP / peak) if 0 < peak < TARGET_PSP else 1.0
            weight = min(max(weight, 1e-3), 1e5)
        trace = simulate(model, step, total, spikes=[(at, float(weight), port)], record=names)
        out.append(
            {
                "port": port,
                "weight": weight,
                "at": at,
                "t": trace.t,
                "series": trace.series,
                "spikes": trace.spikes,
            }
        )
    return out


def pulse_response(model: Model, opts: dict, names: list[str], current: dict, default_amplitude: float) -> dict:
    amplitude = opts["pulse_amplitude"]
    amplitude = default_amplitude if amplitude is None else float(amplitude)
    start, stop = float(opts["pulse_start"]), float(opts["pulse_stop"])
    trace = simulate(
        model,
        float(opts["step"]),
        float(opts["pulse_total"]),
        current=current,
        drive=lambda t: amplitude if start <= t < stop else 0.0,
        record=names,
    )
    return {
        "amplitude": amplitude,
        "start": start,
        "stop": stop,
        "t": trace.t,
        "series": trace.series,
        "spikes": trace.spikes,
    }


def _rate(model: Model, opts: dict, current: dict, amplitude: float) -> float:
    """The spikes per second of a run with a constant current."""
    duration = float(opts["fi_duration"])
    trace = simulate(model, float(opts["step"]), duration, current=current, drive=lambda t: amplitude, record=[])
    return _sig(len(trace.spikes) / (duration / 1000.0))


def fi_curve(model: Model, opts: dict, current: dict, default_max: float, onset: float | None = None) -> dict:
    """Rates for currents from 0 to the top in even steps and, when the current at which the neuron starts to fire
    (*onset*) is known, a fine segment around it: ``fi_fine_before`` currents below it, the onset itself and
    ``fi_fine_after`` above it, ``fi_fine_step`` apart. The rate rises steeply there, and the even steps are too coarse
    to show how. ``currents`` and ``rates`` are the whole curve in order; ``fine`` is the segment on its own."""
    top = opts["fi_max"]
    top = default_max if top is None else float(top)
    n = int(opts["fi_points"])
    duration = float(opts["fi_duration"])
    coarse = [_sig(top * k / (n - 1)) for k in range(n)]
    fine: list[float] = []
    before, after = int(opts["fi_fine_before"]), int(opts["fi_fine_after"])
    if onset is not None and before + after > 0:
        step = float(opts["fi_fine_step"])
        fine = [_sig(onset + k * step) for k in range(-before, after + 1) if onset + k * step >= 0]
    low, high = (fine[0], fine[-1]) if fine else (0.0, -1.0)
    amplitudes = sorted({*[c for c in coarse if not low <= c <= high], *fine})  # no coarse current inside the segment
    rates = {a: _rate(model, opts, current, a) for a in amplitudes}
    return {
        "currents": amplitudes,
        "rates": [rates[a] for a in amplitudes],
        "duration": duration,
        "fine": {
            "onset": onset,
            "step": float(opts["fi_fine_step"]),
            "currents": fine,
            "rates": [rates[a] for a in fine],
        }
        if fine
        else None,
    }


def characterise(model: Model, opts: dict) -> dict:
    """All three experiments, with what the plots need to label them."""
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
