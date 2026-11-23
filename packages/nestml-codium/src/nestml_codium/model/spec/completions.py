"""Completion and hover for the editor, read from the language spec (``spec/data``), never from lists written here.

The spec is the snapshot of the installed NESTML (the newest one shipped when there is none for it), so a name is
offered only if that NESTML knows it. Units: the SI units models use, bare and with the prefixes people write
(``T G M k m u n p f``); the spec holds all of NESTML's 3775 names, astronomy and cgs units among them, which
would bury every other suggestion. Units are matched case-sensitively (``mV`` is not ``MV``).
"""

from __future__ import annotations

from functools import lru_cache

from nestml_codium.model.spec.generate import FULL_SET
from nestml_codium.model.spec.load import load_best_spec

COMMON_PREFIXES = ("T", "G", "M", "k", "m", "u", "n", "p", "f")
COMMON_UNITS = (
    "s",
    "m",
    "g",
    "A",
    "K",
    "mol",
    "cd",
    "Hz",
    "N",
    "Pa",
    "J",
    "W",
    "C",
    "V",
    "F",
    "ohm",
    "S",
    "Wb",
    "T",
    "H",
)
RANK = {"type": 0, "keyword": 1, "function": 2, "variable": 3, "unit": 4}  # what a short prefix lists first


def _signature(name: str, f: dict) -> str:
    return f"{name}({f.get('doc_params', ', '.join(f['params']))})"


def _function_texts(name: str, f: dict) -> tuple[str, str]:
    """``(detail, hover)``: the signature, and the signature with what the docs say (or that they say nothing)."""
    signature = _signature(name, f)
    note = f["description"] if f.get("description") else "predefined in NESTML, not in its docs"
    return signature, f"`{signature}`: {note}"


def vocabulary() -> dict:
    """The word lists the editor's highlighter needs, from the same spec (and the same unit list) as completion."""
    spec = load_best_spec()
    lexicon = spec["lexicon"]
    return {
        "nestml_version": spec["nestml_version"],
        "blocks": [*lexicon["blocks"], *lexicon["handlers"]],
        "keywords": list(lexicon["keywords"]),
        "types": list(lexicon["types"]),
        "atoms": list(lexicon["literals"]),
        "units": _unit_names(spec["units"]),
    }


def _units(units: dict) -> list[tuple[str, str, str | None]]:
    """The units offered, as ``(name, base, prefix)``: each common base bare, then with the common prefixes it has."""
    out = []
    for base in COMMON_UNITS:
        if base not in units["prefixed"] and base not in units["base"]:
            continue  # this NESTML does not know it
        prefixes = units["prefixed"].get(base, [])
        available = set(units["prefixes"][FULL_SET] if prefixes == FULL_SET else prefixes)
        out.append((base, base, None))
        out += [(p + base, base, p) for p in COMMON_PREFIXES if p in available]
    return out


def _unit_names(units: dict) -> list[str]:
    return [name for name, _, _ in _units(units)]


def _unit_text(name: str, base: str, prefix: str | None, units: dict) -> str:
    """What a unit is, as far as the spec knows: what it measures and, with a prefix, how it relates to its base."""
    dimension = units["dimensions"].get(base)
    measures = f": a unit of {dimension.replace('/', ', ')}" if dimension else ""
    if prefix is None:
        return f"`{name}`{measures}" if measures else f"`{name}`: a unit"
    return f"`{name}` = 10^{units['prefixes'][prefix]} {base}{measures}"


@lru_cache(maxsize=1)
def _tables() -> tuple[list[dict], dict[str, str]]:
    spec = load_best_spec()
    lexicon, described = spec["lexicon"], spec["descriptions"]
    items = [{"label": t, "type": "type", "detail": "built-in type"} for t in lexicon["types"]]
    literals = [w for w in lexicon["literals"] if w.islower()]  # `True` is accepted but `true` is what is written
    words = [*lexicon["blocks"], *lexicon["handlers"], *lexicon["keywords"], *literals]
    items += [{"label": w, "type": "keyword", "detail": described.get(w, "keyword")} for w in words]
    hover = {w: described[w] for w in words if w in described}
    for name, f in spec["functions"].items():
        detail, text = _function_texts(name, f)
        items.append({"label": name, "type": "function", "detail": detail})
        hover[name] = text
    for name, v in spec["variables"].items():
        text = f"{name} {v['type']}" + (f": {v['description']}" if v.get("description") else "")
        items.append({"label": name, "type": "variable", "detail": text})
        hover[name] = text
    for name, base, prefix in _units(spec["units"]):
        items.append({"label": name, "type": "unit", "detail": "physical unit"})
        hover.setdefault(name, _unit_text(name, base, prefix, spec["units"]))  # a word with another meaning keeps it
    return items, hover


def _matches(item: dict, prefix: str, lowered: str) -> bool:
    if item["type"] == "unit":
        return item["label"].startswith(prefix)
    return item["label"].lower().startswith(lowered)


def complete(prefix: str, limit: int = 50, types: list[str] | None = None) -> list[dict]:
    """Items whose label starts with ``prefix``; ``types`` (some of ``RANK``) keeps only those kinds, before the cap."""
    if not isinstance(prefix, str):
        raise ValueError("prefix must be a string")
    if types is not None and not (isinstance(types, list) and all(t in RANK for t in types)):
        raise ValueError(f"types must be a list of: {', '.join(RANK)}")
    p = prefix.lower()
    found = [i for i in _tables()[0] if _matches(i, prefix, p) and (types is None or i["type"] in types)]
    found.sort(key=lambda i: (i["label"] != prefix, i["label"].lower() != p, RANK[i["type"]]))  # exact, then by kind
    return found[:limit]


def hover(word: str) -> str | None:
    if not isinstance(word, str):
        raise ValueError("word must be a string")
    return _tables()[1].get(word)
