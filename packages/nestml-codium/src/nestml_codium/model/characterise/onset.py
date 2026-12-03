"""The current at which a neuron starts to fire (its rheobase), found by runs instead of worked out from parameters.

The formula of ``experiments.rheobase`` is exact for a leaky integrate-and-fire neuron and wrong for an adapting or a
conductance-heavy one, and it is missing for a model without those parameters. So the formula is only the first guess:
two runs just above and just below it confirm it, and when they do not, a search between a current that does not make
the neuron fire and one that does finds the onset.
"""

from __future__ import annotations

from typing import Any

from nestml_codium.model.characterise.experiments import Model, _sig, simulate

RUN_MS = 300.0  # long enough for the membrane to settle, short enough that a search is a few seconds
CONFIRM = 0.01  # the guess is kept when the neuron fires 1 % above it and does not 1 % below it
START = 100.0  # the first current tried above when there is no guess (the unit of the current)
DOUBLINGS = 12  # how far up it looks for a current that makes the neuron fire: START * 2**12
MAX_STEPS = 20  # halvings of the bracket


def find_onset(model: Model, step: float, current: dict, guess: float | None) -> dict[str, Any] | None:
    """``{"value", "how"}`` for the smallest current that makes the neuron fire (``how`` is ``confirmed`` when the
    *guess* was right, else ``measured``), or None when it fires with no current or with none that was tried."""

    def fires(amplitude: float) -> bool:
        trace = simulate(model, step, RUN_MS, current=current, drive=lambda t: amplitude, record=[], until_spike=True)
        return bool(trace.spikes)

    if fires(0.0):
        return None  # it fires by itself: there is no current at which it starts
    if guess and fires(guess * (1 + CONFIRM)) and not fires(guess * (1 - CONFIRM)):
        return {"value": guess, "how": "confirmed"}
    low, high = 0.0, guess * 2 if guess else START
    for _ in range(DOUBLINGS):
        if fires(high):
            break
        low, high = high, high * 2
    else:
        return None
    for _ in range(MAX_STEPS):
        if high - low <= max(0.1, high * 0.001):
            break
        middle = (low + high) / 2
        low, high = (low, middle) if fires(middle) else (middle, high)
    return {"value": _sig(high), "how": "measured"}
