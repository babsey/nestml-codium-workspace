"""Hand-written descriptions of keywords and blocks: the docs have no table for them, so they are curated here.

``build.py`` puts the ones that match the lexicon into the spec; a word without a description, or a description
without a word, is listed in the spec's ``discrepancies``.
"""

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
    "True": "Boolean literal (`true` is the usual spelling).",
    "False": "Boolean literal (`false` is the usual spelling).",
    "spike": "Spike port or output type.",
    "continuous": "Continuous port or output type.",
    "inhibitory": "Input qualifier for inhibitory spikes.",
    "excitatory": "Input qualifier for excitatory spikes.",
}
