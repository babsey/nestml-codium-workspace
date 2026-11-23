"""Load and check the spec snapshots ``nestml-<version>.json``.

Two places are searched, in this order: the user's folder (``default_specs_dir()``, where ``nestml-gen-spec`` writes:
``$NESTML_SPECS_DIR``, else ``~/.local/share/nestml/model_specs``) and the snapshots shipped in ``data/``. So a NESTML
that was upgraded after this package was released only needs ``nestml-gen-spec``, not a new release.
"""

from __future__ import annotations

import importlib.metadata
import json
import os
from pathlib import Path

DATA_DIR = Path(__file__).parent / "data"
REQUIRED = ("spec_version", "nestml_version", "lexicon", "descriptions", "functions", "variables", "units")
SECTIONS = ("lexicon", "descriptions", "functions", "variables", "units", "discrepancies")  # what a client may ask for
LEXICON = ("types", "blocks", "handlers", "keywords", "decorators", "operators", "literals")


def default_specs_dir() -> Path:
    """Where ``nestml-gen-spec`` writes: ``$NESTML_SPECS_DIR``, else ``<data home>/nestml/model_specs``."""
    env = os.environ.get("NESTML_SPECS_DIR")
    if env:
        return Path(env).expanduser()
    return Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local" / "share")) / "nestml" / "model_specs"


def spec_dirs() -> list[Path]:
    """The folders searched for a snapshot, the user's first."""
    return [default_specs_dir(), DATA_DIR]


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


def _read(path: Path) -> dict:
    try:
        spec = json.loads(path.read_text(encoding="utf-8"))
    except ValueError as exc:
        raise ValueError(f"{path.name} is not JSON: {exc}") from exc
    problems = validate_spec(spec)
    if problems:
        raise ValueError(f"{path.name} is not a valid spec: {'; '.join(problems)}")
    return spec


def load_spec(version: str | None = None, data_dir: Path | None = None) -> dict:
    """The snapshot for ``version`` (default: the installed NESTML); ``ValueError`` when there is none or it is bad.

    With ``data_dir`` only that folder is looked in. Without it the user's folder is tried before the shipped one, and
    a bad file in the user's folder is passed over (the editor must not break on it), unless no other folder has it.
    """
    version = version or installed_version()
    if version is None:
        raise ValueError("NESTML is not installed; name a version")
    errors: list[ValueError] = []
    for folder in [data_dir] if data_dir else spec_dirs():
        path = snapshot_path(version, folder)
        if path.is_file():
            try:
                return _read(path)
            except ValueError as exc:
                errors.append(exc)
    if errors:
        raise errors[0]
    raise ValueError(f"no spec snapshot for NESTML {version}; run nestml-gen-spec")


def available_versions() -> list[str]:
    """Every version with a snapshot in a searched folder, newest first."""
    found = {p.stem.removeprefix("nestml-") for d in spec_dirs() for p in d.glob("nestml-*.json")}
    return sorted(found, key=_version_key, reverse=True)


def load_best_spec() -> dict:
    """The snapshot of the installed NESTML, else the newest one there is (the editor must work on a newer NESTML)."""
    try:
        return load_spec()
    except ValueError as first:
        for version in available_versions():
            try:
                return load_spec(version)
            except ValueError:
                continue
        raise first


def _version_key(version: str) -> tuple:
    return tuple(int(x) if x.isdigit() else 0 for x in version.split("."))
