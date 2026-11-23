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
# The predefined functions of the NESTML language reference ("Predefined functions", doc/nestml_language.rst).
# `tests/test_knowledge.py` checks every name against the real NESTML and, when the docs were fetched, against them.
FUNCTIONS = {
    "min": "`min(x, y)`: minimum of two values of the same type.",
    "max": "`max(x, y)`: maximum of two values of the same type.",
    "abs": "`abs(x)`: absolute value.",
    "clip": "`clip(x, y, z)`: x limited to the range [y, z].",
    "exp": "`exp(x)`: exponential.",
    "log10": "`log10(x)`: base 10 logarithm.",
    "ln": "`ln(x)`: natural logarithm.",
    "expm1": "`expm1(x)`: exponential of x minus 1.",
    "sin": "`sin(x)`: sine.",
    "cos": "`cos(x)`: cosine.",
    "tan": "`tan(x)`: tangent.",
    "sinh": "`sinh(x)`: hyperbolic sine.",
    "cosh": "`cosh(x)`: hyperbolic cosine.",
    "tanh": "`tanh(x)`: hyperbolic tangent.",
    "erf": "`erf(x)`: error function.",
    "erfc": "`erfc(x)`: complementary error function.",
    "ceil": "`ceil(x)`: ceiling.",
    "floor": "`floor(x)`: floor.",
    "round": "`round(x)`: rounded value.",
    "random_normal": "`random_normal(mean, std)`: sample from a normal distribution.",
    "random_poisson": "`random_poisson(rate)`: sample from a Poisson distribution.",
    "random_uniform": "`random_uniform(offset, scale)`: sample from the interval [offset, offset + scale).",
    "delta": "`delta(t)`: Dirac delta impulse at time t.",
    "convolve": "`convolve(f, g)`: convolution of kernel f with spike input port g.",
    "info": '`info(s)`: log the string s with level "info".',
    "warning": '`warning(s)`: log the string s with level "warning".',
    "print": "`print(s)`: print the string s without a line break.",
    "println": "`println(s)`: print the string s with a line break.",
    "integrate_odes": "`integrate_odes()`: integrate the ODEs of the equations block.",
    "emit_spike": "`emit_spike()`: in the update block, fire a spike stamped with the current time.",
    "steps": "`steps(t)`: convert a time into a number of simulation steps.",
    "resolution": "`resolution()`: the current time step in ms.",
    "timestep": "`timestep()`: in the update block, the current time step in ms.",
}

# Predefined variables and constants ("Predefined variables and constants" in the language reference). `inf` is
# in KEYWORDS: the lexer treats it as a literal.
VARIABLES = {
    "t": ("variable", "The current simulation time (read only)."),
    "e": ("constant", "Euler's constant (2.718...)."),
    "pi": ("constant", "pi (3.14159...)."),
}


def _all() -> list[dict]:
    items = [{"label": t, "type": "type", "detail": "built-in type"} for t in TYPES]
    items += [{"label": k, "type": "keyword", "detail": d} for k, d in {**BLOCKS, **KEYWORDS}.items()]
    items += [{"label": u, "type": "unit", "detail": "physical unit"} for u in UNITS]
    items += [{"label": f, "type": "function", "detail": d} for f, d in FUNCTIONS.items()]
    items += [{"label": v, "type": kind, "detail": d} for v, (kind, d) in VARIABLES.items()]
    return items


_ITEMS = _all()
_HOVER = {**BLOCKS, **KEYWORDS, **FUNCTIONS, **{v: d for v, (_, d) in VARIABLES.items()}}


def complete(prefix: str, limit: int = 50) -> list[dict]:
    if not isinstance(prefix, str):
        raise ValueError("prefix must be a string")
    p = prefix.lower()
    return [i for i in _ITEMS if i["label"].lower().startswith(p)][:limit]


def hover(word: str) -> str | None:
    if not isinstance(word, str):
        raise ValueError("word must be a string")
    return _HOVER.get(word)
