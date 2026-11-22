"""Static NESTML vocabulary (from the PyNestMLLexer keywords) for completion and hover."""

from __future__ import annotations

TYPES = ("integer", "real", "string", "boolean", "void")
BLOCKS = {
    "model": "Top-level neuron or synapse model: `model <name>:`.",
    "state": "`state:` block: dynamic variables that change during simulation.",
    "parameters": "`parameters:` block: constants that are fixed during simulation.",
    "internals": "`internals:` block: values derived from parameters, computed once.",
    "equations": "`equations:` block: ODEs (`V_m' = ...`), kernels and inline expressions.",
    "input": "`input:` block: spike and continuous input ports.",
    "output": "`output:` block: `spike` or `continuous` output.",
    "update": "`update:` block: statements executed every simulation step.",
    "onReceive": "`onReceive(port):` event handler run for each received spike.",
    "onCondition": "`onCondition(expr):` handler run when the condition becomes true.",
}
KEYWORDS = {
    "function": "Define a function: `function f(x real) real:`.",
    "inline": "Inline expression: `inline name type = expr`.",
    "kernel": "Kernel definition, e.g. `kernel g = exp(-t/tau)`.",
    "recordable": "Mark a state variable as recordable.",
    "return": "Return a value from a function.",
    "if": "Conditional.",
    "elif": "Else-if branch.",
    "else": "Else branch.",
    "for": "`for i in 0 ... N step 1:` loop.",
    "while": "While loop.",
    "in": "Used in `for` loops.",
    "step": "Loop step size.",
    "and": "Logical and.",
    "or": "Logical or.",
    "not": "Logical not.",
    "inf": "Infinity literal.",
    "true": "Boolean literal.",
    "false": "Boolean literal.",
    "spike": "Spike port or output type.",
    "continuous": "Continuous port or output type.",
    "inhibitory": "Input qualifier for inhibitory spikes.",
    "excitatory": "Input qualifier for excitatory spikes.",
}
UNITS = ("mV", "V", "ms", "s", "Hz", "nS", "pA", "nA", "pF", "ohm", "Mohm", "mol", "kg", "m", "K")
FUNCTIONS = {
    "emit_spike": "Emit a spike from the update block: `emit_spike()`.",
    "integrate_odes": "Integrate the ODEs of the equations block: `integrate_odes()`.",
    "convolve": "Convolve a kernel with an input port: `convolve(g, spikes)`.",
    "exp": "Exponential function.",
    "log": "Natural logarithm.",
    "ln": "Natural logarithm.",
    "sin": "Sine.",
    "cos": "Cosine.",
    "tan": "Tangent.",
    "sqrt": "Square root.",
    "abs": "Absolute value.",
    "min": "Minimum of two values.",
    "max": "Maximum of two values.",
    "clip": "Clip a value to a range: `clip(x, lo, hi)`.",
    "random_normal": "Draw from a normal distribution.",
    "random_uniform": "Draw from a uniform distribution.",
    "resolution": "Simulation time step.",
    "steps": "Convert a time to simulation steps.",
    "print": "Print without newline.",
    "println": "Print with newline.",
}


def _all() -> list[dict]:
    items = [{"label": t, "type": "type", "detail": "built-in type"} for t in TYPES]
    items += [{"label": k, "type": "keyword", "detail": d} for k, d in {**BLOCKS, **KEYWORDS}.items()]
    items += [{"label": u, "type": "unit", "detail": "physical unit"} for u in UNITS]
    items += [{"label": f, "type": "function", "detail": d} for f, d in FUNCTIONS.items()]
    return items


_ITEMS = _all()
_HOVER = {**BLOCKS, **KEYWORDS, **FUNCTIONS}


def complete(prefix: str, limit: int = 50) -> list[dict]:
    if not isinstance(prefix, str):
        raise ValueError("prefix must be a string")
    p = prefix.lower()
    return [i for i in _ITEMS if i["label"].lower().startswith(p)][:limit]


def hover(word: str) -> str | None:
    if not isinstance(word, str):
        raise ValueError("word must be a string")
    return _HOVER.get(word)
