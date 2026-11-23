"""``nestml-fetch-docs``: download the NESTML model docs from GitHub and store them as Markdown."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from nestml_codium.knowledge.docs_fetch import default_docs_dir, fetch_docs
from nestml_codium.knowledge.models_fetch import FetchError, default_ref


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="nestml-fetch-docs", description=__doc__)
    parser.add_argument("--ref", default=None, help=f"git tag or branch of nest/nestml (default: {default_ref()})")
    parser.add_argument("--dest", type=Path, default=None, help=f"target folder (default: {default_docs_dir()})")
    args = parser.parse_args(argv)
    try:
        report = fetch_docs(args.dest, args.ref)
    except FetchError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    print(f"{len(report.saved)} model docs from nest/nestml@{report.ref} saved to {report.dest}/models")
    for name, reason in report.failed.items():
        print(f"  failed {name}: {reason}", file=sys.stderr)
    return 1 if report.failed or not report.saved else 0


if __name__ == "__main__":
    raise SystemExit(main())
