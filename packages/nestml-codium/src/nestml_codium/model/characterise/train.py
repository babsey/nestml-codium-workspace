"""A spike train at a rate: the response of the neuron to a Poisson train on each of its spike ports.

The weight of a spike is the setting, or, when there is none, worked out so that the neuron is driven to about nine
tenths of the way to its threshold on average: the mean depolarisation of a train at rate *r* is ``r * w * A``, with *A*
the area under the response to one spike of weight 1 (measured by a run of its own), so ``w = 0.9 * gap / (r * A)``.
The neuron then fires now and then, when the train happens to bunch up, as a neuron driven by many inputs does. It is a
first-order estimate (a linear neuron): a conductance-based neuron gets the same weight and behaves as it behaves.
"""

from __future__ import annotations

import random
from collections.abc import Iterator

from nestml_codium.model.characterise.experiments import Model, read_state, simulate

MAX_SPIKES = 5000  # of a train: more would not be seen on a plot and would make the result large
PROBE_MS = 200.0  # the run that measures the response to one spike
TARGET_SHARE = 0.9  # of the way to the threshold, on average, for the automatic weight


def poisson_times(rate: float, duration: float, seed: int) -> list[float]:
    """Spike times (ms) of a Poisson train of *rate* Hz over *duration* ms; the same seed gives the same train."""
    if rate <= 0:
        return []
    rng = random.Random(seed)
    mean = 1000.0 / rate
    times: list[float] = []
    t = rng.expovariate(1.0 / mean)
    while t < duration and len(times) < MAX_SPIKES:
        times.append(round(t, 3))
        t += rng.expovariate(1.0 / mean)
    return times


def regular_times(rate: float, duration: float) -> list[float]:
    """Spike times (ms) of a regular train of *rate* Hz over *duration* ms: one every 1000 / rate ms, the first half an
    interval in (not at 0, where the run has not settled)."""
    if rate <= 0:
        return []
    interval = 1000.0 / rate
    count = min(int(max(0.0, duration - interval / 2) // interval) + 1, MAX_SPIKES)
    return [round(interval / 2 + k * interval, 3) for k in range(count) if interval / 2 + k * interval < duration]


BURST_SPIKES = 5  # spikes in a burst (the default of the setting ``burst_spikes``)
BURST_GAP_MS = 5.0  # between the spikes of a burst, 200 Hz inside it (the default of ``burst_gap``)


def bursting_times(rate: float, duration: float, spikes: int = BURST_SPIKES, gap: float = BURST_GAP_MS) -> list[float]:
    """Spike times (ms) of a bursting train over *duration* ms whose mean rate is *rate* Hz: bursts of *spikes* spikes,
    *gap* ms apart, one burst every ``spikes * 1000 / rate`` ms (at least the length of a burst plus a gap, so a rate
    above ``1000 / gap`` Hz is a train of bursts that follow each other at that distance)."""
    if rate <= 0:
        return []
    span = spikes * gap
    period = max(spikes * 1000.0 / rate, span)
    times: list[float] = []
    start = period / 2
    while start < duration and len(times) < MAX_SPIKES:
        times.extend(round(start + k * gap, 3) for k in range(spikes) if start + k * gap < duration)
        start += period
    return times[:MAX_SPIKES]


def train_times(
    kind: str, rate: float, duration: float, seed: int, burst: tuple[int, float] = (BURST_SPIKES, BURST_GAP_MS)
) -> list[float]:
    """The spike times of a train of this kind (``poisson``, ``regular`` or ``bursting``, with *burst* as spikes and
    gap)."""
    if kind == "regular":
        return regular_times(rate, duration)
    if kind == "bursting":
        return bursting_times(rate, duration, *burst)
    return poisson_times(rate, duration, seed)


def unit_area(model: Model, step: float, variable: str, port: str) -> float:
    """The area (unit of the variable times ms) between the response to one spike of weight 1 and where it started."""
    probe = simulate(model, step, PROBE_MS, spikes=[(10.0, 1.0, port)], record=[variable])
    values = probe.series[variable]
    dt = probe.t[1] - probe.t[0] if len(probe.t) > 1 else step
    return sum(v - values[0] for v in values) * dt


def auto_weight(area: float, gap: float | None, rate: float) -> float:
    """The weight that takes a train of *rate* Hz to about nine tenths of *gap* (threshold minus rest), or 1."""
    if not gap or gap <= 0 or not area or rate <= 0:
        return 1.0
    weight = TARGET_SHARE * gap / ((rate / 1000.0) * abs(area))
    return min(max(float(f"{weight:.2g}"), 1e-3), 1e5)


def effect_of(area: float) -> str:
    """Whether a spike excites or inhibits: it raises the membrane potential, or lowers it (the sign of the area)."""
    return "inhibitory" if area < 0 else "excitatory"


def port_effects(model: Model, step: float, primary: str, ports: list[str]) -> list[dict]:
    """For each spike port, whether its spikes excite or inhibit (from the response to one spike: only the step)."""
    return [{"port": port, "effect": effect_of(unit_area(model, step, primary, port))} for port in ports]


def port_drives(model: Model, opts: dict, primary: str, ports: list[str], threshold: float | None) -> list[dict]:
    """For each spike port: whether it excites or inhibits, and the weight of its spikes (the setting, or the one that
    takes a train at ``train_rate`` to about nine tenths of the way to the threshold)."""
    step = float(opts["step"])
    rate = float(opts["train_rate"])
    out = []
    for port in ports:
        area = unit_area(model, step, primary, port)
        weight = opts["train_weight"]
        if weight is None:
            rest = model.make(step)
            gap = None if threshold is None else threshold - read_state(rest, primary)
            weight = auto_weight(area, gap, rate)
        out.append({"port": port, "effect": effect_of(area), "weight": weight})
    return out


def train_runs(model: Model, opts: dict, names: list[str], drives: list[dict]) -> list[dict]:
    """One run for each spike port: a train at ``train_rate`` Hz for ``train_duration`` ms, Poisson (with a seed of its
    own for each port), regular (``train_kind`` 1) or bursting (2: ``burst_spikes`` spikes ``burst_gap`` ms apart)."""
    step = float(opts["step"])
    rate = float(opts["train_rate"])
    duration = float(opts["train_duration"])
    burst = (int(opts["burst_spikes"]), float(opts["burst_gap"]))
    out = []
    for i, drive in enumerate(drives):
        seed = int(opts["train_seed"]) + i  # the ports get trains of their own
        kind = ("poisson", "regular", "bursting")[int(opts["train_kind"])]
        times = train_times(kind, rate, duration, seed, burst)
        spikes = [(t, float(drive["weight"]), drive["port"]) for t in times]
        trace = simulate(model, step, duration, spikes=spikes, record=names)
        out.append(
            {
                "port": drive["port"],
                "effect": drive["effect"],
                "rate": rate,
                "weight": drive["weight"],
                "kind": kind,
                **({"burst": {"spikes": burst[0], "gap": burst[1]}} if kind == "bursting" else {}),
                "seed": seed,
                "inputs": times,
                "t": trace.t,
                "series": trace.series,
                "spikes": trace.spikes,
            }
        )
    return out


def train_response(
    model: Model, opts: dict, primary: str, names: list[str], ports: list[str], threshold: float | None
) -> list[dict]:
    """The runs of the trains, with the weights worked out first."""
    return train_runs(model, opts, names, port_drives(model, opts, primary, ports, threshold))


def sweep_plan(opts: dict, drives: list[dict]) -> dict:
    """The input rates of the sweep, for each excitatory spike port, with the weight the train of that port was given.

    An inhibitory port (one spike lowers the membrane potential) is left out: however fast its spikes come, they never
    make the neuron fire, so its curve would be a line at zero."""
    top = opts["sweep_max"]
    top = 2.0 * float(opts["train_rate"]) if top is None else float(top)
    n = int(opts["sweep_points"])
    rates = [float(f"{top * k / (n - 1):.6g}") for k in range(n)]
    return {
        "duration": float(opts["sweep_duration"]),
        "ports": [
            {"port": d["port"], "weight": d["weight"], "rates": rates}
            for d in drives
            if d.get("effect") != "inhibitory"
        ],
    }


def sweep_points(
    model: Model, opts: dict, plan: dict, known: dict[tuple[str, float], float] | None = None
) -> Iterator[dict]:
    """The output rate for each input rate, one after the other (a generator: the curve can grow on the screen).

    The weight is the same all along (that of the train), so the curve shows how the neuron answers a stronger drive;
    each run is a Poisson train of its own (seeds of their own, so the same settings give the same curve). The
    outputs in *known* (``(port, rate)``: a sweep that was stopped, same settings) are not made again."""
    step = float(opts["step"])
    duration = float(plan["duration"])
    for i, port in enumerate(plan["ports"]):
        for k, rate in enumerate(port["rates"]):
            if known is not None and (port["port"], rate) in known:
                yield {"port": port["port"], "rate": rate, "out": known[(port["port"], rate)]}
                continue
            seed = int(opts["train_seed"]) + 100 * (i + 1) + k
            times = poisson_times(rate, duration, seed)
            spikes = [(t, float(port["weight"]), port["port"]) for t in times]
            trace = simulate(model, step, duration, spikes=spikes, record=[])
            yield {"port": port["port"], "rate": rate, "out": float(f"{len(trace.spikes) / (duration / 1000.0):.6g}")}
