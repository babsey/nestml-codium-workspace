"""A neuron made with some of its parameters set to other values than the model's.

The generated constructor assigns every parameter (``self.P_.tau_m = 10.``) and then works out what depends on them
(``self.S_.V_m = self.P_.E_L``, the internal variables). Writing into ``P_`` afterwards changes only the first. Here the
neuron is made from a subclass whose ``Parameters_`` holds the chosen values while the constructor runs, so the state,
the internal variables and the parameters that are worked out from others all follow, with no new code generation."""

from __future__ import annotations

from typing import Any


def write_parameters(neuron: Any, values: dict[str, float], step: float) -> None:
    """The cheaper way: write the values into ``P_`` and make the internal variables again. The state keeps the values
    it was made with."""
    for name, value in values.items():
        setattr(neuron.P_, name, value)
    recompute = getattr(neuron, "recompute_internal_variables", None)
    if callable(recompute):
        recompute(step)


def construct(cls: Any, step: float, values: dict[str, float]) -> Any:
    """``cls(step)`` with the parameters in *values* set while it is made. A value the constructor never assigned is
    written afterwards (``write_parameters``); a class without ``Parameters_`` is made as it is and written to."""
    if not values:
        return cls(step)
    base = getattr(cls, "Parameters_", None)
    if base is None:
        neuron = cls(step)
        write_parameters(neuron, values, step)
        return neuron
    hit: set[str] = set()
    pinning = [True]

    class Pinned(cls):  # type: ignore[misc, valid-type]
        class Parameters_(base):  # type: ignore[misc, valid-type]
            def __setattr__(self, key: str, value: Any) -> None:
                if pinning[0] and key in values:
                    hit.add(key)
                    value = values[key]
                super().__setattr__(key, value)

    neuron = Pinned(step)
    pinning[0] = False  # a parameter set later (``set_<name>``) is the caller's
    missed = {k: v for k, v in values.items() if k not in hit}
    if missed:
        write_parameters(neuron, missed, step)
    return neuron
