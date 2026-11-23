"""NESTML Codium: the engine, the HTTP API and the browser editor for NESTML (.nestml) models.

The parts, each in its own folder:

- ``core``: the basics everything else builds on (findings, the versioned workspace of models).
- ``model``: the NESTML model itself: the language spec, and the checks of a model (validation, code generation).
- ``knowledge``: what comes from outside: the official NESTML models and docs, fetched from GitHub.
- ``workbench``: the local web app: the one service object, the HTTP API, the editor's static files.

``wiring.py`` puts the parts together (shared by the web app and the MCP server) and ``cli.py`` is the
``nestml-codium`` command.

No MCP here; `nestml_mcp_server` is the adapter that exposes it to an MCP host.
"""
