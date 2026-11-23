"""Read the facts of the installed NESTML: ``python -m nestml_codium.model.spec.generate`` prints them as JSON.

Runs in the NESTML interpreter, so it uses only the standard library and pynestml (like ``model/validate/worker.py``).
It holds what pynestml knows by itself: keywords, operators, predefined functions and variables, and the units.
Descriptions come from the docs, in ``build.py``. pynestml prints to stdout, so the JSON goes to the real stdout
after the import noise is sent to stderr.
"""

from __future__ import annotations

import importlib.metadata
import json
import re
import sys
from typing import Any

TYPES = ("integer", "real", "string", "boolean", "void")
BLOCKS = ("model", "state", "parameters", "internals", "update", "equations", "input", "output")
HANDLERS = ("onReceive", "onCondition")
PREFIXES = {  # symbol -> power of ten; "u" and the two micro signs are the same prefix
    "Y": 24, "Z": 21, "E": 18, "P": 15, "T": 12, "G": 9, "M": 6, "k": 3, "h": 2, "da": 1, "d": -1, "c": -2,
    "m": -3, "u": -6, "µ": -6, "μ": -6, "n": -9, "p": -12, "f": -15, "a": -18, "z": -21, "y": -24,
}  # fmt: skip
FULL_SET = "si"  # the prefix set that nearly every prefixable unit has (the others are listed one by one)
_TEMPLATE = re.compile(r"^_template_(\d+)$")


def _type_name(symbol: Any) -> str:
    text = symbol.print_symbol()
    m = _TEMPLATE.match(text)
    return f"T{m.group(1)}" if m else text  # a template type is a type variable: T0, T1


def lexicon() -> dict:
    """Keywords by kind, and the operators, from the generated lexer (token names ``*_KEYWORD``)."""
    from antlr4 import InputStream
    from pynestml.generated.PyNestMLLexer import PyNestMLLexer

    # literalNames and symbolicNames are not aligned by index in this generated lexer, so ask the lexer which
    # token each literal makes (its first token) instead of pairing the two lists.
    pairs = []
    for literal in PyNestMLLexer.literalNames:
        if not literal.startswith("'") or len(literal) < 3:
            continue
        text = literal.strip("'")
        token = PyNestMLLexer(InputStream(text)).nextToken()
        if token.text == text:
            pairs.append((PyNestMLLexer.symbolicNames[token.type], text))
    words = [w for s, w in pairs if s.endswith("_KEYWORD")]
    special = {*TYPES, *BLOCKS, *HANDLERS}
    return {
        "types": [w for w in words if w in TYPES],
        "blocks": [w for w in words if w in BLOCKS],
        "handlers": [w for w in words if w in HANDLERS],
        "keywords": [w for w in words if w not in special],
        "decorators": [w for s, w in pairs if s.startswith("DECORATOR_")],
        "operators": [w for s, w in pairs if not s.endswith("_KEYWORD") and not s.startswith("DECORATOR_")],
        "literals": boolean_literals(PyNestMLLexer),
    }


def boolean_literals(lexer_class) -> list[str]:
    """The spellings of BOOLEAN_LITERAL (a pattern, not a keyword token), found by lexing the candidates."""
    from antlr4 import InputStream

    found = []
    for spelling in ("true", "True", "false", "False"):
        token = lexer_class(InputStream(spelling)).nextToken()
        if token.text == spelling and lexer_class.symbolicNames[token.type] == "BOOLEAN_LITERAL":
            found.append(spelling)
    return found


def functions() -> dict:
    from pynestml.symbols.predefined_functions import PredefinedFunctions

    out = {}
    for name, symbol in sorted(PredefinedFunctions.get_function_symbols().items()):
        params = [_type_name(p) for p in symbol.get_parameter_types()]
        out[name] = {"params": params, "returns": _type_name(symbol.get_return_type())}
    return out


def variables() -> dict:
    from pynestml.symbols.predefined_variables import PredefinedVariables

    return {
        n: {"type": s.get_type_symbol().print_symbol()} for n, s in sorted(PredefinedVariables.get_variables().items())
    }


def units() -> dict:
    """``{"prefixes": ..., "base": [...], "prefixed": {base: "si" | [prefix, ...]}, "dimensions": {...}}``.

    ``expand_units`` turns it back into the exact set of names pynestml knows (checked here, so a wrong split
    cannot be written).
    """
    from pynestml.symbols.predefined_units import PredefinedUnits

    unit_of = {name: u.get_unit() for name, u in PredefinedUnits.get_units().items()}
    split: dict[str, tuple[str, str]] = {}  # prefixed name -> (prefix, base name)
    for name, unit in unit_of.items():
        for prefix, power in PREFIXES.items():
            base = name[len(prefix) :]
            if name.startswith(prefix) and base in unit_of and base != name:
                try:
                    same = abs(unit.to(unit_of[base]) / 10**power - 1) < 1e-9
                except Exception:  # noqa: BLE001 - astropy raises UnitConversionError for odd pairs
                    same = False
                if same:
                    split[name] = (prefix, base)
                    break
    by_base: dict[str, set[str]] = {}
    for prefix, base in split.values():
        by_base.setdefault(base, set()).add(prefix)
    common = max(by_base.values(), key=lambda s: (sum(1 for x in by_base.values() if x == s), len(s)))
    prefixed = {b: (FULL_SET if p == common else sorted(p)) for b, p in sorted(by_base.items())}
    result = {
        "prefixes": {FULL_SET: sorted(common), **{p: PREFIXES[p] for p in sorted(PREFIXES)}},
        "base": sorted(n for n in unit_of if n not in split),
        "prefixed": prefixed,
        "dimensions": {b: str(unit_of[b].physical_type) for b in sorted(by_base) if b in unit_of},
    }
    if expand_units(result) != set(unit_of):
        raise RuntimeError("the compact unit list does not expand to the units pynestml knows")
    return result


def expand_units(compact: dict) -> set[str]:
    """Every unit name a compact ``units`` section stands for."""
    names = set(compact["base"])
    for base, prefixes in compact["prefixed"].items():
        names.update(p + base for p in (compact["prefixes"][FULL_SET] if prefixes == FULL_SET else prefixes))
    return names


def facts() -> dict:
    from pynestml.frontend.pynestml_frontend import init_predefined

    init_predefined()
    return {
        "nestml_version": importlib.metadata.version("NESTML"),
        "lexicon": lexicon(),
        "functions": functions(),
        "variables": variables(),
        "units": units(),
    }


def main() -> int:
    real_stdout, sys.stdout = sys.stdout, sys.stderr  # pynestml prints to stdout; the JSON must be alone on it
    try:
        text = json.dumps(facts(), sort_keys=True)
    finally:
        sys.stdout = real_stdout
    print(text)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
