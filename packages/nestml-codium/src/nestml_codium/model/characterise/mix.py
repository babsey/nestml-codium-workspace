"""Trains on every spike port at once: the response of the neuron to a mix of excitatory and inhibitory input.

Each port gets a Poisson train of its own (a seed of its own): the excitatory ports at ``mix_exc_rate``, the inhibitory
ones at ``mix_inh_rate``, each with the weight of its train in the spike-train figure. The rates default to the rate of
that figure for the excitatory ports and to a share of it for the inhibitory ones: equal drive from both would cancel
and the neuron would not fire at all.
"""

from __future__ import annotations

from nestml_codium.model.characterise.experiments import Model, simulate
from nestml_codium.model.characterise.train import poisson_times

INHIBITORY_SHARE = 0.3  # of the excitatory rate, when ``mix_inh_rate`` is not set
NO_MIX = "The model has fewer than two spike input ports: there is no mix of trains to make."


def mix_rates(opts: dict) -> tuple[float, float]:
    """The rate of the excitatory ports and the rate of the inhibitory ones (Hz)."""
    excitatory = opts["mix_exc_rate"]
    excitatory = float(opts["train_rate"]) if excitatory is None else float(excitatory)
    inhibitory = opts["mix_inh_rate"]
    return excitatory, INHIBITORY_SHARE * excitatory if inhibitory is None else float(inhibitory)


def mix_response(model: Model, opts: dict, names: list[str], drives: list[dict]) -> dict:
    """One run with a train on every spike port. A model with fewer than two ports has only a ``message``."""
    if len(drives) < 2:
        return {"message": NO_MIX}
    step = float(opts["step"])
    duration = float(opts["mix_duration"])
    excitatory, inhibitory = mix_rates(opts)
    ports = []
    spikes: list[tuple[float, float, str]] = []
    for i, drive in enumerate(drives):
        rate = inhibitory if drive["effect"] == "inhibitory" else excitatory
        times = poisson_times(rate, duration, int(opts["mix_seed"]) + i)
        ports.append(
            {
                "port": drive["port"],
                "effect": drive["effect"],
                "rate": rate,
                "weight": drive["weight"],
                "inputs": times,
            }
        )
        spikes.extend((t, float(drive["weight"]), drive["port"]) for t in times)
    spikes.sort()
    trace = simulate(model, step, duration, spikes=spikes, record=names)
    return {
        "duration": duration,
        "seed": int(opts["mix_seed"]),
        "ports": ports,
        "rate": float(f"{len(trace.spikes) / (duration / 1000.0):.6g}"),
        "t": trace.t,
        "series": trace.series,
        "spikes": trace.spikes,
    }
