"""The three experiments of the NESTML model pages, run on the neuron that NESTML generated.

They need only what the generated Python class offers, so a small fake class tests them without NESTML:

- ``S_`` and ``P_``: objects whose attributes are the state variables and the parameters (in the order of the model);
- ``B_``: the input buffers, where a continuous input port is an attribute;
- ``step(t, dt)``, ``handle(t, weight, port)``, ``get_spiking_input_ports()`` and ``emit_spike`` (set by the caller).

All times are in ms, as in NESTML's Python target. A current is in the unit of its port, usually pA.
"""

from __future__ import annotations

import math
import random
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
    build: Callable[[float, dict[str, float]], Any] | None = None  # a neuron with some parameters set (``pinned.py``)
    pinned: dict[str, float] = field(default_factory=dict)  # the parameters that ``make`` sets, when there is a build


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
    until_spike: bool = False,  # stop at the first spike of the neuron (to ask only whether it fires)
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
        if until_spike and out:
            break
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


def ramp_response(model: Model, opts: dict, names: list[str], current: dict, default_maximum: float) -> dict:
    """A current that rises in a straight line from 0 to its largest value: the response, and the current at which the
    neuron fires its first spike (the onset as a slow rise finds it; None when it does not fire)."""
    maximum = opts["ramp_max"]
    maximum = default_maximum if maximum is None else float(maximum)
    duration = float(opts["ramp_duration"])
    trace = simulate(
        model,
        float(opts["step"]),
        duration,
        current=current,
        drive=lambda t: maximum * t / duration,
        record=names,
    )
    first = _sig(maximum * trace.spikes[0] / duration) if trace.spikes else None
    return {
        "maximum": maximum,
        "duration": duration,
        "first_spike_at": first,
        "t": trace.t,
        "series": trace.series,
        "spikes": trace.spikes,
    }


NOISE_HOLD_MS = 2.0  # how long a sample of the noise is held
NOISE_KINDS = ("white", "ou")  # ``noise_kind`` 0 and 1


def ou_drive(mean: float, std: float, tau: float, rng: random.Random) -> Callable[[float], float]:
    """An Ornstein-Uhlenbeck current: it wanders around *mean* with the standard deviation *std* (of the whole run, not
    of a step) and forgets where it was after about *tau* ms. Updated exactly for the time since the last call, so the
    step does not change the process. The first value is a draw from the stationary distribution."""
    state: dict[str, float | None] = {"t": None, "x": 0.0}

    def drive(t: float) -> float:
        last = state["t"]
        if last is None:
            x = rng.gauss(0.0, 1.0)
        else:
            decay = math.exp(-(t - last) / tau)
            x = float(state["x"]) * decay + math.sqrt(max(0.0, 1.0 - decay * decay)) * rng.gauss(0.0, 1.0)
        state["t"], state["x"] = t, x
        return mean + std * x

    return drive


def noise_response(model: Model, opts: dict, names: list[str], current: dict, onset: float | None) -> dict:
    """A noisy current: a mean and Gaussian noise, the same for the same seed. The noise is a new sample every
    ``NOISE_HOLD_MS`` (a sample at every time step would be smoothed away by the membrane, whatever its size), or an
    Ornstein-Uhlenbeck process with the correlation time ``noise_tau`` (``noise_kind`` 1). The defaults, built from the
    onset, keep the mean below it and let the noise carry the neuron over it now and then."""
    mean, std = opts["noise_mean"], opts["noise_std"]
    mean = (_nice(0.8 * onset) if onset else 400.0) if mean is None else float(mean)
    std = (_nice(0.3 * onset) if onset else 300.0) if std is None else float(std)
    duration = float(opts["noise_duration"])
    rng = random.Random(int(opts["noise_seed"]))
    held: dict[str, float] = {"slot": -1.0, "value": 0.0}

    def white(t: float) -> float:
        slot = t // NOISE_HOLD_MS
        if slot != held["slot"]:
            held["slot"], held["value"] = slot, rng.gauss(0.0, 1.0)
        return mean + std * held["value"]

    kind = NOISE_KINDS[int(opts["noise_kind"])]
    tau = float(opts["noise_tau"])
    drive = ou_drive(mean, std, tau, rng) if kind == "ou" else white

    trace = simulate(
        model,
        float(opts["step"]),
        duration,
        current=current,
        drive=drive,
        record=names,
    )
    return {
        "mean": mean,
        "std": std,
        "duration": duration,
        "seed": int(opts["noise_seed"]),
        "kind": kind,
        **({"tau": tau} if kind == "ou" else {}),
        "rate": _sig(len(trace.spikes) / (duration / 1000.0)),
        "t": trace.t,
        "series": trace.series,
        "spikes": trace.spikes,
    }


def _rate(model: Model, opts: dict, current: dict, amplitude: float) -> float:
    """The spikes per second of a run with a constant current."""
    duration = float(opts["fi_duration"])
    trace = simulate(model, float(opts["step"]), duration, current=current, drive=lambda t: amplitude, record=[])
    return _sig(len(trace.spikes) / (duration / 1000.0))


def fi_plan(opts: dict, default_max: float, onset: float | None) -> tuple[list[float], list[float]]:
    """The currents of the f-I curve, in order, and those of its fine segment: currents from 0 to the top in even steps
    and, when the current at which the neuron starts to fire (*onset*) is known, a fine segment around it:
    ``fi_fine_before`` currents below it, the onset itself and ``fi_fine_after`` above it, ``fi_fine_step`` apart. The
    rate rises steeply there, and the even steps are too coarse to show how. No even current lies inside the segment."""
    top = opts["fi_max"]
    top = default_max if top is None else float(top)
    n = int(opts["fi_points"])
    coarse = [_sig(top * k / (n - 1)) for k in range(n)]
    fine: list[float] = []
    before, after = int(opts["fi_fine_before"]), int(opts["fi_fine_after"])
    if onset is not None and before + after > 0:
        step = float(opts["fi_fine_step"])
        fine = [_sig(onset + k * step) for k in range(-before, after + 1) if onset + k * step >= 0]
    low, high = (fine[0], fine[-1]) if fine else (0.0, -1.0)
    return sorted({*[c for c in coarse if not low <= c <= high], *fine}), fine


def fi_points(
    model: Model, opts: dict, current: dict, amplitudes: list[float], known: dict[float, float] | None = None
):
    """The rate for each current, one after the other (a generator: the first ones can be shown while the rest run).
    The rates in *known* (a curve that was stopped, made with the same settings) are not made again."""
    for amplitude in amplitudes:
        if known is not None and amplitude in known:
            yield amplitude, known[amplitude]
        else:
            yield amplitude, _rate(model, opts, current, amplitude)


def fi_curve(model: Model, opts: dict, current: dict, default_max: float, onset: float | None = None) -> dict:
    """The whole f-I curve at once: ``currents`` and ``rates`` in order, and ``fine``, the fine segment on its own."""
    amplitudes, fine = fi_plan(opts, default_max, onset)
    rates = dict(fi_points(model, opts, current, amplitudes))
    return {
        "currents": amplitudes,
        "rates": [rates[a] for a in amplitudes],
        "duration": float(opts["fi_duration"]),
        "fine": {
            "onset": onset,
            "step": float(opts["fi_fine_step"]),
            "currents": fine,
            "rates": [rates[a] for a in fine],
        }
        if fine
        else None,
    }
