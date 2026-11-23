"""``nestml-fetch-models``: download the NESTML model library from GitHub into the shared folder."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from nestml_codium.knowledge.models_fetch import FetchError, default_library_dir, default_ref, fetch_models


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="nestml-fetch-models", description=__doc__)
    parser.add_argument("--ref", default=None, help=f"git tag or branch of nest/nestml (default: {default_ref()})")
    parser.add_argument("--kind", action="append", dest="kinds", help="neurons or synapses (repeatable; default all)")
    parser.add_argument("--dest", type=Path, default=None, help=f"target folder (default: {default_library_dir()})")
    args = parser.parse_args(argv)
    try:
        report = fetch_models(args.dest, args.ref, args.kinds)
    except FetchError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    print(f"{len(report.saved)} models from nest/nestml@{report.ref} saved to {report.dest}")
    for key, reason in report.failed.items():
        print(f"  failed {key}: {reason}", file=sys.stderr)
    if report.skipped:
        print(f"  skipped {len(report.skipped)} files with unexpected paths", file=sys.stderr)
    return 1 if report.failed or not report.saved else 0


if __name__ == "__main__":
    raise SystemExit(main())
