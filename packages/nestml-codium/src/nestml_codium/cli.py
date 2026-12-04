"""``nestml-codium``: serve the browser workbench on loopback."""

from __future__ import annotations

import argparse
import secrets
import sys
import webbrowser
from pathlib import Path

import uvicorn

from nestml_codium.wiring import DEFAULT_PORT, build_parts
from nestml_codium.workbench.api import create_app
from nestml_codium.workbench.settings import resolve


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="nestml-codium", description="NESTML code editor")
    parser.add_argument("--port", type=int, default=None, help=f"default: the settings file, else {DEFAULT_PORT}")
    parser.add_argument("--workspace", type=Path, default=None, help="directory holding model versions")
    parser.add_argument("--library-dir", type=Path, default=None, help="directory of the fetched NESTML models")
    parser.add_argument("--docs-dir", type=Path, default=None, help="directory of the fetched NESTML docs")
    parser.add_argument("--no-open", action="store_true", help="do not open a browser")
    args = parser.parse_args(argv)
    cli = {
        "port": args.port,
        "workspace": str(args.workspace) if args.workspace else None,
        "library_dir": str(args.library_dir) if args.library_dir else None,
        "docs_dir": str(args.docs_dir) if args.docs_dir else None,
    }
    settings = resolve(cli)  # command line, then environment, then the settings file, then the defaults
    port = settings.values["port"]
    if not 1024 <= port <= 65535:
        parser.error("--port must be between 1024 and 65535")
    for problem in settings.problems:
        print(f"settings file: {problem}", file=sys.stderr)

    def folder(key: str) -> Path:
        return Path(settings.values[key]).expanduser()

    parts = build_parts(
        folder("workspace"),
        settings.values["nestml_python"],
        folder("library_dir"),
        docs_dir=folder("docs_dir"),
        settings=settings,
    )
    parts.core.warm_up()  # import pynestml in the background so the first check is not slow
    token = secrets.token_urlsafe(24)
    url = f"http://127.0.0.1:{port}/?t={token}"
    print(f"NESTML Codium: {url}")
    if not args.no_open:
        webbrowser.open(url)
    uvicorn.run(create_app(parts.core, token, port), host="127.0.0.1", port=port, log_level="warning")


if __name__ == "__main__":
    main()
