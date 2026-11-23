# nestml-mcp-server: plan

Thin MCP glue over `nestml-codium`, mirroring `nest-mcp-server` in `../nest-mcp-server_v2`.
`mcp>=2,<3`, `MCPServer("nestml", instructions=...)`, stdio transport. Source files under 400 lines.

## Layout (`src/nestml_mcp_server/`)
- `server.py`: `create_server()` builds parts via nestml-codium's `wiring.build_parts()`, registers
  everything, `main()` runs stdio. `INSTRUCTIONS` tells the agent to call `get_nestml_environment`
  first, then `check_code` / `validate_model`.
- `guards.py`: `tool_guard` / `resource_guard` turn `ValueError` into `ToolError` /
  `ResourceNotFoundError` (SDK v2 masks other exceptions).
- `server_models.py`, `server_docs.py`, `server_generate.py`, `server_workbench.py`, `server_app.py`:
  one `register_*(mcp, ...)` each. `prompt_texts.py` has no SDK import.

## Surface
- Tools: `get_nestml_environment`, `list_models`, `get_model`, `save_model` (new version, never
  overwrites), `check_code` (unsaved code), `list_model_versions`, `validate_model`, `explain_error`,
  `generate_code`, `search_docs`, `edit_model` (MCP App or loopback link), `get_ui_state`.
- App-only tools (`visibility=["app"]`): `workbench_*`, returning `{ok:true,data}` or
  `{ok:false,kind:"conflict"|"invalid",message}`.
- Resources: `nestml://models`, `nestml://models/{id}`, `nestml://models/{id}/versions/{n}`,
  `nestml://docs/models/...`, `nestml://spec[/{section}]` (the language spec), `nestml://library/...`,
  `ui://nestml/code-editor.html`.
- Prompts: `write_neuron(description)`, `debug_model(model_id, error)`.
- `.mcp.json` at the repo root registers `uv run nestml-mcp-server`.

## Status
- DONE: `guards.py`, `server_models.py` (tools `list_models`, `get_model`, `save_model`, `check_code`,
  `validate_model`, `list_model_versions`, `search_syntax`; resources `nestml://models[...]`),
  `server_workbench.py` (`edit_model` returns a loopback link, `get_ui_state`), `prompt_texts.py`,
  `server.py`, `.mcp.json`. 7 in-memory-client tests.
- DONE: `server_library.py` with `fetch_model_library` (network, GitHub), `list_library_models`,
  `get_library_model`, `import_library_model`; 4 tests with an injected fake downloader.
- DONE: `get_nestml_environment` (in `server_workbench.py`; the report is built by the engine's
  `workbench/environment.py`): NESTML version and whether the validator can run (`ready`, `problem`), workspace and
  library folders with counts, validator state, limits, and whether the browser editor is running. The agent
  instructions say to call it first. 2 MCP tests plus 6 engine tests.
- NOT built: `explain_error`, `generate_code`, `search_docs`, docs resources,
  `server_app.py` (MCP App page and `workbench_*` app-only tools), `server_generate.py`.
- DONE: `check_generation` (in `server_models.py`): asks NESTML to generate code for saved or unsaved text and returns
  a verdict (generated / model_errors / inconclusive / timeout / internal); the agent instructions explain it.
- NEXT: pick from `LIMITATIONS.md` (a "Fetch from GitHub" editor button, the MCP App path).
- The instructions text in `server.py` mentions only tools that exist; update it when adding new ones.

## Verification
- Tests via an in-memory MCP client: every tool, envelope shapes, guard error mapping.
- `uv run nestml-mcp-server` from an MCP client; call `check_code`, `save_model`, `edit_model`.
