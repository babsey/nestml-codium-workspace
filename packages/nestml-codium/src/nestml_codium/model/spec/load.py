"""Load and check the committed spec snapshots (``spec/data/nestml-<version>.json``)."""

from __future__ import annotations

import importlib.metadata
import json
from pathlib import Path

DATA_DIR = Path(__file__).parent / "data"
REQUIRED = ("spec_version", "nestml_version", "lexicon", "descriptions", "functions", "variables", "units")
SECTIONS = ("lexicon", "descriptions", "functions", "variables", "units", "discrepancies")  # what a client may ask for
LEXICON = ("types", "blocks", "handlers", "keywords", "decorators", "operators", "literals")


def snapshot_path(version: str, data_dir: Path | None = None) -> Path:
    return (data_dir or DATA_DIR) / f"nestml-{version}.json"


def installed_version() -> str | None:
    try:
        return importlib.metadata.version("NESTML")
    except importlib.metadata.PackageNotFoundError:
        return None


def validate_spec(spec: object) -> list[str]:
    """The problems of a spec as plain messages (empty when it is well formed)."""
    if not isinstance(spec, dict):
        return ["the spec must be an object"]
    problems = [f"missing section: {k}" for k in REQUIRED if k not in spec]
    lexicon = spec.get("lexicon")
    if isinstance(lexicon, dict):
        problems += [f"lexicon.{k} must be a list of strings" for k in LEXICON if not _strings(lexicon.get(k))]
    else:
        problems.append("lexicon must be an object")
    for name, f in (spec.get("functions") or {}).items():
        if not (_strings(f.get("params")) and isinstance(f.get("returns"), str)):
            problems.append(f"function {name}: params (list) and returns (string) are required")
    for name, v in (spec.get("variables") or {}).items():
        if not isinstance(v.get("type"), str):
            problems.append(f"variable {name}: type is required")
    units = spec.get("units")
    if not (isinstance(units, dict) and all(k in units for k in ("prefixes", "base", "prefixed", "dimensions"))):
        problems.append("units needs prefixes, base, prefixed and dimensions")
    return problems


def _strings(value: object) -> bool:
    return isinstance(value, list) and all(isinstance(x, str) for x in value)


def load_spec(version: str | None = None, data_dir: Path | None = None) -> dict:
    """The snapshot for ``version`` (default: the installed NESTML); ``ValueError`` when there is none or it is bad."""
    version = version or installed_version()
    if version is None:
        raise ValueError("NESTML is not installed; name a version")
    path = snapshot_path(version, data_dir)
    if not path.is_file():
        raise ValueError(f"no spec snapshot for NESTML {version}; run nestml-gen-spec")
    spec = json.loads(path.read_text(encoding="utf-8"))
    problems = validate_spec(spec)
    if problems:
        raise ValueError(f"{path.name} is not a valid spec: {'; '.join(problems)}")
    return spec


def load_best_spec() -> dict:
    """The snapshot of the installed NESTML, else the newest shipped (the editor must work on a newer NESTML)."""
    try:
        return load_spec()
    except ValueError:
        found = sorted(DATA_DIR.glob("nestml-*.json"), key=lambda p: _version_key(p.stem.removeprefix("nestml-")))
        if not found:
            raise
        return load_spec(found[-1].stem.removeprefix("nestml-"))


def _version_key(version: str) -> tuple:
    return tuple(int(x) if x.isdigit() else 0 for x in version.split("."))
