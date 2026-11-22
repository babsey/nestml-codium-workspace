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
  `nestml://docs/...`, `ui://nestml/code-editor.html`.
- Prompts: `write_neuron(description)`, `debug_model(model_id, error)`.
- `.mcp.json` at the repo root registers `uv run nestml-mcp-server`.

## Status
- DONE: `guards.py`, `server_models.py` (tools `list_models`, `get_model`, `save_model`, `check_code`,
  `validate_model`, `list_model_versions`, `search_syntax`; resources `nestml://models[...]`),
  `server_workbench.py` (`edit_model` returns a loopback link, `get_ui_state`), `prompt_texts.py`,
  `server.py`, `.mcp.json`. 7 in-memory-client tests.
- DONE: `server_library.py` with `fetch_model_library` (network, GitHub), `list_library_models`,
  `get_library_model`, `import_library_model`; 4 tests with an injected fake downloader.
- NOT built: `get_nestml_environment`, `explain_error`, `generate_code`, `search_docs`, docs resources,
  `server_app.py` (MCP App page and `workbench_*` app-only tools), `server_generate.py`.
- NEXT: `get_nestml_environment` (NESTML version, interpreter), then the MCP App path once the UI is
  verified in a browser.
- The instructions text in `server.py` mentions only tools that exist; update it when adding new ones.

## Verification
- Tests via an in-memory MCP client: every tool, envelope shapes, guard error mapping.
- `uv run nestml-mcp-server` from an MCP client; call `check_code`, `save_model`, `edit_model`.
