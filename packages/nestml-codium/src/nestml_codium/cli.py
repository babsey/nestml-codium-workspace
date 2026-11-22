"""``nestml-codium``: serve the browser workbench on loopback."""

from __future__ import annotations

import argparse
import secrets
import webbrowser
from pathlib import Path

import uvicorn

from nestml_codium.wiring import DEFAULT_PORT, build_parts
from nestml_codium.workbench.api import create_app


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="nestml-codium", description="NESTML code editor")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--workspace", type=Path, default=None, help="directory holding model versions")
    parser.add_argument("--no-open", action="store_true", help="do not open a browser")
    args = parser.parse_args(argv)
    if not 1024 <= args.port <= 65535:
        parser.error("--port must be between 1024 and 65535")

    parts = build_parts(args.workspace)
    parts.core.warm_up()  # import pynestml in the background so the first check is not slow
    token = secrets.token_urlsafe(24)
    url = f"http://127.0.0.1:{args.port}/?t={token}"
    print(f"NESTML Codium: {url}")
    if not args.no_open:
        webbrowser.open(url)
    uvicorn.run(create_app(parts.core, token, args.port), host="127.0.0.1", port=args.port, log_level="warning")


if __name__ == "__main__":
    main()
