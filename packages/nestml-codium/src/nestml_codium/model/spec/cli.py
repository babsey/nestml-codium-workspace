"""``nestml-gen-spec``: write the spec of the installed NESTML to the user's folder, or check that it is current."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from nestml_codium.model.spec.build import SpecError, build_spec, fact_part
from nestml_codium.model.spec.load import DATA_DIR, default_specs_dir, snapshot_path, validate_spec


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="nestml-gen-spec", description=__doc__)
    parser.add_argument(
        "--python", default=None, help="the interpreter with NESTML (default: $NESTML_PYTHON, else this one)"
    )
    parser.add_argument(
        "--docs", type=Path, default=None, help="the folder of the fetched docs (default: the shared one)"
    )
    where = parser.add_mutually_exclusive_group()
    where.add_argument(
        "--out", type=Path, default=None, help=f"output folder (default: {default_specs_dir()}, $NESTML_SPECS_DIR)"
    )
    where.add_argument(
        "--shipped", action="store_true", help="use the snapshots shipped in the package (for maintainers; committed)"
    )
    parser.add_argument("--check", action="store_true", help="write nothing; exit 1 if the file is stale or missing")
    args = parser.parse_args(argv)
    try:
        spec = build_spec(args.python, args.docs)
    except SpecError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2
    problems = validate_spec(spec)
    if problems:
        print("error: the built spec is not valid: " + "; ".join(problems), file=sys.stderr)
        return 2
    folder = DATA_DIR if args.shipped else (args.out or default_specs_dir())
    path = snapshot_path(spec["nestml_version"], folder)
    if args.check:
        if not path.is_file():
            print(f"stale: {path} is missing", file=sys.stderr)
            return 1
        if fact_part(json.loads(path.read_text(encoding="utf-8"))) != fact_part(spec):
            print(
                f"stale: {path} differs from what NESTML {spec['nestml_version']} says; run nestml-gen-spec",
                file=sys.stderr,
            )
            return 1
        print(f"{path.name} is current")
        return 0
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(spec, indent=1, sort_keys=True, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"wrote {path} ({len(spec['functions'])} functions, docs {spec['docs_ref'] or 'not used'})")
    for kind, names in spec["discrepancies"].items():
        if names:
            print(f"  {kind}: {', '.join(names)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
