"""Build the spec: pynestml's facts (``generate.py``, run in the NESTML interpreter) merged with the docs.

pynestml wins where it and the docs disagree: a function pynestml has is in the spec even if the docs do not list
it (``documented: false``), and a name only the docs list is left out. Every such case goes into
``discrepancies``, so a reviewer sees it instead of finding out later. Descriptions of keywords and blocks are the
hand-written ones of ``model/spec/descriptions.py`` (``curated``): the docs have no table for them.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path

from nestml_codium.knowledge.docs_fetch import default_docs_dir
from nestml_codium.model.spec.descriptions import BLOCKS, KEYWORDS

SPEC_VERSION = 1
ROW = re.compile(r"^\| `(\w+)` \|(.*)\|\s*$", re.M)
SOURCE = re.compile(r"nest/nestml (\S+)")
# the parts pynestml decides: the ones a snapshot check compares (the docs may not be at hand)
FACT_KEYS = ("nestml_version", "lexicon", "units")


class SpecError(RuntimeError):
    """The spec could not be built (no interpreter, the generator failed)."""


def run_generator(python: str | None = None, timeout: float = 120) -> dict:
    """Ask the NESTML interpreter (``python``, $NESTML_PYTHON, else this one) for its facts."""
    exe = python or os.environ.get("NESTML_PYTHON") or sys.executable
    try:
        proc = subprocess.run(
            [exe, "-m", "nestml_codium.model.spec.generate"],
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise SpecError(f"cannot run {exe}: {exc}") from exc
    if proc.returncode != 0:
        raise SpecError(f"the generator failed ({proc.returncode}): {proc.stderr.strip()[-500:]}")
    try:
        return json.loads(proc.stdout)
    except ValueError as exc:
        raise SpecError("the generator did not print JSON") from exc


def _section(markdown: str, heading: str) -> str:
    parts = markdown.split(f"#### {heading}", 1)
    return parts[1].split("####", 1)[0] if len(parts) == 2 else ""


def parse_docs(markdown: str) -> dict:
    """The function and variable tables of ``functions.md`` (see ``knowledge/docs_fetch.py``)."""
    functions, variables = {}, {}
    for name, rest in ROW.findall(_section(markdown, "Predefined functions")):
        cells = [c.strip() for c in rest.split(" | ")]
        functions[name] = {"doc_params": cells[0] if cells else "", "description": " ".join(cells[1:]).strip()}
    for name, rest in ROW.findall(_section(markdown, "Predefined variables and constants")):
        variables[name] = {"description": rest.strip()}
    source = SOURCE.search(markdown.splitlines()[0]) if markdown else None
    return {"functions": functions, "variables": variables, "ref": source.group(1) if source else None}


def merge(facts: dict, docs: dict | None) -> dict:
    """The spec from pynestml's facts and (optionally) the parsed docs."""
    spec = {"spec_version": SPEC_VERSION, **{k: facts[k] for k in ("nestml_version", "lexicon")}}
    curated = {**BLOCKS, **KEYWORDS}
    words = {w for kind in ("blocks", "handlers", "keywords", "decorators", "literals") for w in facts["lexicon"][kind]}
    spec["descriptions"] = {w: curated[w] for w in sorted(words) if w in curated}
    documented = docs["functions"] if docs else {}
    spec["functions"] = {
        name: {**f, **({**documented[name], "documented": True} if name in documented else {"documented": False})}
        for name, f in facts["functions"].items()
    }
    doc_vars = docs["variables"] if docs else {}
    spec["variables"] = {n: {**v, **doc_vars.get(n, {})} for n, v in facts["variables"].items()}
    spec["units"] = facts["units"]
    spec["docs_ref"] = docs["ref"] if docs else None
    spec["discrepancies"] = discrepancies(spec, facts, docs, curated, words)
    return spec


def discrepancies(spec: dict, facts: dict, docs: dict | None, curated: dict, words: set[str]) -> dict:
    found = {
        "words_without_description": sorted(words - set(curated)),
        "descriptions_for_unknown_words": sorted(set(curated) - words),
    }
    if docs:
        found["functions_not_in_docs"] = sorted(n for n, f in spec["functions"].items() if not f["documented"])
        found["functions_only_in_docs"] = sorted(set(docs["functions"]) - set(facts["functions"]))
        found["variables_not_in_docs"] = sorted(set(facts["variables"]) - set(docs["variables"]))
        found["variables_only_in_docs"] = sorted(set(docs["variables"]) - set(facts["variables"]))
    return found


def build_spec(python: str | None = None, docs_dir: Path | None = None) -> dict:
    facts = run_generator(python)
    path = Path(docs_dir or default_docs_dir()) / "functions.md"
    docs = parse_docs(path.read_text(encoding="utf-8")) if path.is_file() else None
    return merge(facts, docs)


def fact_part(spec: dict) -> dict:
    """What pynestml decides in a spec (for ``--check``): versions, lexicon, units, function types, variable types."""
    return {
        **{k: spec[k] for k in FACT_KEYS},
        "functions": {n: {"params": f["params"], "returns": f["returns"]} for n, f in spec["functions"].items()},
        "variables": {n: {"type": v["type"]} for n, v in spec["variables"].items()},
    }
