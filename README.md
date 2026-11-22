# NESTML Codium

A web code editor for NESTML (`.nestml`) plus an MCP server, modelled on nest-codium / nest-mcp-server.
Plans: [`packages/nestml-codium/PLAN.md`](packages/nestml-codium/PLAN.md),
[`packages/nestml-mcp-server/PLAN.md`](packages/nestml-mcp-server/PLAN.md).

Also in `packages/nestml-codium/`: [LIMITATIONS](packages/nestml-codium/LIMITATIONS.md),
[OPEN_QUESTIONS](packages/nestml-codium/OPEN_QUESTIONS.md),
[THINGS_TO_KNOW](packages/nestml-codium/THINGS_TO_KNOW.md).

- `packages/nestml-codium`: engine (versioned workspace, pynestml validator) and CodeMirror 6 editor.
- `packages/nestml-mcp-server`: stdio MCP server over the same core.

## Run

```bash
uv sync
uv run nestml-codium            # editor at http://127.0.0.1:8766/?t=<token> (printed)
uv run nestml-mcp-server        # MCP server on stdio
uv run nestml-fetch-models      # download the official NESTML models from GitHub (nest/nestml)
```

The fetched models go to the shared folder `~/.local/share/nestml-codium/library/<neurons|synapses>/`.
In the editor, **Library…** loads one of them (unsaved until you press Save).
Over MCP: `fetch_model_library`, `list_library_models`, `get_library_model`, `import_library_model`.

MCP client config: see `.mcp.json`.

Env: `NESTML_WORKSPACE_DIR` (model storage), `NESTML_LIBRARY_DIR` (fetched library), `NESTML_PYTHON` (interpreter with NESTML installed).

## Develop

```bash
uv run pytest -q && uv run ruff check .
cd packages/nestml-codium/ui && pnpm install && pnpm check && pnpm build   # rebuilds committed static/
pnpm e2e   # optional: browser tests in headless Chromium (see THINGS_TO_KNOW.md); `pnpm format` fixes style
scripts/test-nestml-versions.sh   # optional, ~1.5 min: the suite against the built wheels with NESTML 9.0.0 and 9.0.1
```

NESTML (module `pynestml`) is a declared dependency: `NESTML>=9.0`. Everything is tested on NESTML 9.0.0 and 9.0.1.
NESTML 8 is not supported (models differ between the major versions; the bundled `iaf_psc_delta` example is 9.x-only).

## Status

Done: versioned workspace, validator with line/column findings, HTTP API (token, Host/Origin guards),
MCP tools/resources/prompts, editor with highlighting, lint, completion, hover, save.
Not yet: MCP App delivery (`McpBackend`), code generation tool, browser-level tests.
The editor UI has only been built and unit-tested, not exercised in a real browser.
