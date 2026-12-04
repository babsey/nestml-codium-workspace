"""The version of NESTML in the worker's interpreter: part of the key of a kept result, so that a result made with
one version is not shown as the answer of another."""

from __future__ import annotations

import functools
import subprocess

PROBE_TIMEOUT_S = 15
ENGINE = 7  # raise it when the experiments change what a kept part holds: older files are then not served
# (2: the current at which the neuron starts to fire is measured, the f-I curve says when there is none;
# 3: the ramp; 4: the noise; 6: a parameter of the screen is set while the neuron is made;
# 7: the screen is a list of panels, each kept on its own)
UNKNOWN = "?"


@functools.lru_cache(maxsize=8)
def nestml_version(python: str) -> str:
    """What ``python`` says NESTML's version is, once per interpreter; ``?`` when it cannot say (not installed,
    no answer in time). A result is then kept under ``?``, which no version shares."""
    code = "import importlib.metadata as m; print(m.version('NESTML'))"
    try:
        done = subprocess.run([python, "-c", code], capture_output=True, text=True, timeout=PROBE_TIMEOUT_S)
    except (OSError, subprocess.SubprocessError):
        return UNKNOWN
    lines = done.stdout.strip().splitlines()
    return lines[-1].strip() if done.returncode == 0 and lines else UNKNOWN
