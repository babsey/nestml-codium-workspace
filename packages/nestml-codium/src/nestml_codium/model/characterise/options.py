"""The settings of a characterisation: every number is checked and limited, because they come from the browser."""

from __future__ import annotations

import math
import re
from typing import Any

DEFAULTS: dict[str, float | int | None] = {
    "step": 0.1,  # ms, the time step of the simulation
    "weight": None,  # the weight of the spike of the synaptic response; None: so that the response peaks at ~1 mV
    "pulse_amplitude": None,  # None: 1.5 times the current at which the neuron starts to fire (if it can be told)
    "pulse_start": 50.0,  # ms
    "pulse_stop": 150.0,  # ms
    "pulse_total": 250.0,  # ms, the length of the run of the pulse experiment
    "ramp_max": None,  # the largest current of the ramp; None: twice the current at which the neuron starts to fire
    "ramp_duration": 500.0,  # ms, the current rises in a straight line from 0 to ramp_max in this time
    "noise_mean": None,  # the mean of the noisy current; None: 0.8 times the current at which the neuron starts to fire
    "noise_std": None,  # its standard deviation; None: 0.3 times that current
    "noise_duration": 500.0,  # ms
    "noise_seed": 1,  # the same seed gives the same noise
    "fi_max": None,  # the largest current of the f-I curve; None: twice the current at which the neuron starts to fire
    "fi_points": 21,  # currents of the curve, from 0 to fi_max
    "fi_duration": 500.0,  # ms of each run of the curve
    "fi_fine_before": 10,  # currents of the fine segment below the current at which the neuron starts to fire
    "fi_fine_after": 10,  # and above it (both 0: no fine segment)
    "fi_fine_step": 1.0,  # between them, in the unit of the current (pA)
    "train_rate": 200.0,  # Hz, the rate of the Poisson spike train on each spike port
    "train_weight": None,  # the weight of its spikes; None: so that the neuron is driven to about 0.9 of its threshold
    "train_duration": 500.0,  # ms
    "train_kind": 0,  # 0: a Poisson train, 1: a regular one (a spike every 1000 / train_rate ms), 2: a bursting one
    "train_seed": 1,  # the same seed gives the same train
    "noise_kind": 0,  # 0: a new sample every 2 ms, 1: an Ornstein-Uhlenbeck current
    "noise_tau": 10.0,  # ms, the correlation time of the Ornstein-Uhlenbeck current
    "mix_exc_rate": None,  # Hz of each excitatory port in the mix of trains; None: the rate of the spike train
    "mix_inh_rate": None,  # Hz of each inhibitory port; None: 0.3 times the excitatory rate
    "mix_duration": 500.0,  # ms of the run of the mix
    "mix_seed": 1,  # the same seed gives the same trains
    "burst_spikes": 5,  # spikes in a burst of the bursting train
    "burst_gap": 5.0,  # ms between the spikes of a burst
    "sweep_points": 11,  # input rates of the sweep, from 0 to sweep_max
    "sweep_max": None,  # Hz, the largest input rate; None: twice the rate of the spike train
    "sweep_duration": 1000.0,  # ms of each run of the sweep
    "screen_param": None,  # the parameter to change (a name); None: the first of the usual ones the model has
    "screen_measure": "rate",  # what is measured for each value: "rate" at a constant current, "psp", "onset"
    "screen_param2": None,  # a second parameter: the measure is made for every pair of values (None: only the first)
    "screen_points2": 4,  # its values, from screen_from to screen_to times its value
    "screen_from": 0.5,  # the values run from screen_from to screen_to times the value of the model
    "screen_to": 1.5,
    "screen_points": 9,
    "screen_current": None,  # the constant current of the rate; None: 1.5 times the onset of the model
    "screen_duration": 300.0,  # ms of each run
    "screens": None,  # the panels of the parameter screen (a list of the screen_* settings); None: one, from the above
    "part_budget": 30.0,  # s one long figure (sweep, f-I curve, screen) may take: it ends with the points it has
    "run_budget": 150.0,  # s the whole run may take: the worker is killed after it (the parts made so far are kept)
}

IDENTIFIER = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,63}$")

LIMITS: dict[str, tuple[float, float]] = {
    "step": (0.01, 1.0),
    "weight": (-1e6, 1e6),
    "pulse_amplitude": (-1e6, 1e6),
    "pulse_start": (0.0, 5000.0),
    "pulse_stop": (0.0, 5000.0),
    "pulse_total": (10.0, 2000.0),
    "ramp_max": (-1e6, 1e6),
    "ramp_duration": (50.0, 5000.0),
    "noise_mean": (-1e6, 1e6),
    "noise_std": (0.0, 1e6),
    "noise_duration": (50.0, 5000.0),
    "noise_seed": (0, 1_000_000),
    "fi_max": (0.0, 1e6),
    "fi_points": (2, 41),
    "fi_duration": (50.0, 2000.0),
    "fi_fine_before": (0, 50),
    "fi_fine_after": (0, 50),
    "fi_fine_step": (0.001, 100.0),
    "train_rate": (0.1, 1e5),
    "train_weight": (-1e6, 1e6),
    "train_duration": (50.0, 2000.0),
    "train_kind": (0, 2),
    "train_seed": (0, 1_000_000),
    "noise_kind": (0, 1),
    "noise_tau": (0.1, 1000.0),
    "mix_exc_rate": (0.0, 1e5),
    "mix_inh_rate": (0.0, 1e5),
    "mix_duration": (50.0, 2000.0),
    "mix_seed": (0, 1_000_000),
    "burst_spikes": (2, 50),
    "burst_gap": (0.5, 100.0),
    "sweep_points": (2, 41),
    "sweep_max": (0.1, 1e5),
    "sweep_duration": (100.0, 5000.0),
    "screen_from": (-100.0, 100.0),
    "screen_to": (-100.0, 100.0),
    "screen_points": (2, 21),
    "screen_points2": (2, 7),
    "screen_current": (-1e6, 1e6),
    "screen_duration": (50.0, 2000.0),
    "part_budget": (5.0, 600.0),
    "run_budget": (20.0, 1800.0),
}
MAX_PANELS = 6  # panels of the parameter screen
SCREEN_KEYS = (
    "screen_param",
    "screen_param2",
    "screen_measure",
    "screen_from",
    "screen_to",
    "screen_points",
    "screen_points2",
    "screen_current",
    "screen_duration",
)  # the settings of one panel of the screen
# settings that are words: a name of a parameter (None: automatic) and one of the measures
IDENTIFIER_OPTIONS = {"screen_param", "screen_param2"}
CHOICES: dict[str, tuple[str, ...]] = {"screen_measure": ("rate", "psp", "onset")}
INTEGERS = {
    "screen_points",
    "screen_points2",
    "fi_points",
    "fi_fine_before",
    "fi_fine_after",
    "train_seed",
    "train_kind",
    "burst_spikes",
    "mix_seed",
    "noise_kind",
    "noise_seed",
    "sweep_points",
}
OPTIONAL = {
    "weight",
    "pulse_amplitude",
    "ramp_max",
    "noise_mean",
    "noise_std",
    "fi_max",
    "train_weight",
    "sweep_max",
    "mix_exc_rate",
    "mix_inh_rate",
    "screen_param",
    "screen_param2",
    "screen_current",
}  # None means "work it out from the model"


def _word(key: str, value: object) -> str | None:
    """A setting that is a word: a parameter name (empty: automatic) or one of the choices."""
    if not isinstance(value, str):
        raise ValueError(f"option {key} must be text")
    if key in CHOICES:
        if value not in CHOICES[key]:
            raise ValueError(f"option {key} must be one of {', '.join(CHOICES[key])}")
        return value
    if value == "":
        return None
    if not IDENTIFIER.fullmatch(value):
        raise ValueError(f"option {key} must be the name of a parameter")
    return value


def _apply(out: dict, raw: dict) -> None:
    """Put the settings in *raw* into *out*, each checked and limited."""
    for key, value in raw.items():
        if value is None and key in OPTIONAL:
            out[key] = None
            continue
        if key in IDENTIFIER_OPTIONS or key in CHOICES:
            out[key] = _word(key, value)
            continue
        if isinstance(value, bool) or not isinstance(value, int | float) or not math.isfinite(value):
            raise ValueError(f"option {key} must be a finite number")
        low, high = LIMITS[key]
        if not low <= value <= high:
            raise ValueError(f"option {key} must be between {low:g} and {high:g}")
        out[key] = int(value) if key in INTEGERS else float(value)


def _panels(raw: object, base: dict) -> list[dict]:
    """The panels of the screen: each is *base* (the screen_* settings) changed by what its entry in *raw* says."""
    if raw is None:
        return [dict(base)]
    if not isinstance(raw, list) or not 1 <= len(raw) <= MAX_PANELS:
        raise ValueError(f"screens must be a list of 1 to {MAX_PANELS} panels")
    panels = []
    for entry in raw:
        if not isinstance(entry, dict):
            raise ValueError("each screen must be an object")
        unknown = sorted(set(entry) - set(SCREEN_KEYS))
        if unknown:
            raise ValueError(f"unknown screen option: {', '.join(unknown)}")
        panel = dict(base)
        _apply(panel, entry)
        if panel["screen_to"] <= panel["screen_from"]:
            raise ValueError("screen_to must be larger than screen_from")
        panels.append(panel)
    return panels


def panel_options(opts: dict, panel: dict) -> dict:
    """The settings for one panel of the screen: the effective settings with the screen_* ones of that panel."""
    return {**opts, **panel}


def parse_options(raw: object) -> dict[str, Any]:
    """The effective settings: the defaults, changed by *raw* (a dict from the browser), each checked and limited."""
    if raw is None:
        raw = {}
    if not isinstance(raw, dict):
        raise ValueError("options must be an object")
    unknown = sorted(set(raw) - set(DEFAULTS))
    if unknown:
        raise ValueError(f"unknown option: {', '.join(unknown)}")
    out = dict(DEFAULTS)
    _apply(out, {k: v for k, v in raw.items() if k != "screens"})
    if out["screen_to"] <= out["screen_from"]:
        raise ValueError("screen_to must be larger than screen_from")
    if out["pulse_stop"] <= out["pulse_start"]:
        raise ValueError("pulse_stop must be after pulse_start")
    if out["pulse_stop"] > out["pulse_total"]:
        raise ValueError("pulse_stop must not be after pulse_total")
    out["screens"] = _panels(raw.get("screens"), {key: out[key] for key in SCREEN_KEYS})
    return out


# The parts of a characterisation, in the order they are made, and the settings each of them depends on. A part is kept
# (and found again) by these settings alone, so changing one setting makes only the parts that depend on it again.
PARTS = ["psp", "train", "mix", "sweep", "pulse", "ramp", "noise", "fi", "screen"]
PART_KEYS: dict[str, list[str]] = {
    "meta": ["step"],  # the facts about the model: variables, ports, the current input
    "psp": ["step", "weight"],
    "train": [
        "step",
        "train_rate",
        "train_weight",
        "train_duration",
        "train_kind",
        "train_seed",
        "burst_spikes",
        "burst_gap",
    ],
    # the mix takes the weights of the trains (and so their rate)
    "mix": ["step", "train_rate", "train_weight", "mix_exc_rate", "mix_inh_rate", "mix_duration", "mix_seed"],
    # the sweep takes the weights (and the default top rate) of the trains, and their seeds
    "sweep": ["step", "train_rate", "train_weight", "train_seed", "sweep_points", "sweep_max", "sweep_duration"],
    "pulse": ["step", "pulse_amplitude", "pulse_start", "pulse_stop", "pulse_total"],
    "ramp": ["step", "ramp_max", "ramp_duration"],
    "noise": ["step", "noise_mean", "noise_std", "noise_duration", "noise_seed", "noise_kind", "noise_tau"],
    "fi": ["step", "fi_max", "fi_points", "fi_duration", "fi_fine_before", "fi_fine_after", "fi_fine_step"],
    "screen": ["step", "weight", "screens"],  # all the panels: they are kept one by one, as "screen_panel"
    "screen_panel": [  # one panel of the screen, with the screen_* settings of that panel (``panel_options``)
        "step",
        "weight",
        "screen_param",
        "screen_param2",
        "screen_points2",
        "screen_measure",
        "screen_from",
        "screen_to",
        "screen_points",
        "screen_current",
        "screen_duration",
    ],
}


def part_options(part: str, opts: dict) -> dict:
    """The settings that the part depends on (of the effective settings *opts*)."""
    return {key: opts[key] for key in PART_KEYS[part]}


def parse_parts(raw: object) -> list[str]:
    """The parts to make: all of them for None, else those named, in the order they are made."""
    if raw is None:
        return list(PARTS)
    if not isinstance(raw, list) or not all(isinstance(x, str) for x in raw):
        raise ValueError("parts must be a list of names")
    unknown = sorted(set(raw) - set(PARTS))
    if unknown:
        raise ValueError(f"unknown part: {', '.join(unknown)}")
    return [p for p in PARTS if p in raw]
