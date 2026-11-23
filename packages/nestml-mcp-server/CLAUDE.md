# nestml-mcp-server

Thin stdio MCP server over `nestml-codium`. It holds no logic of its own: call `WorkbenchCore`, do not reimplement.
The root `CLAUDE.md` has the commands and workspace-wide gotchas.

## Layout (`src/nestml_mcp_server/`)
- `server.py` - `INSTRUCTIONS` text and `create_server(workspace_dir, library_dir, getter)` (MCP SDK v2 `MCPServer`, `mcp>=2,<3`).
- `server_models.py` - model tools (`check_code`, `check_generation`, `validate_model`, `search_syntax`, save/get/list) and resources.
- `server_docs.py` - `fetch_model_docs` and the resources `nestml://docs/models[/{name}]`, `nestml://docs/functions`, `nestml://docs/language`, `nestml://spec[/{section}]`.
- `server_library.py` - library tools and the resources `nestml://library[/{kind}/{name}]`. `server_workbench.py` - `edit_model`, `get_nestml_environment`, `get_ui_state`.
- `guards.py` - `tool_guard` / `resource_guard` decorators. `prompt_texts.py` - prompt text.

## Rules
- Register new tools in the module that matches their topic; split before a file passes 400 lines.
- Wrap every tool in `tool_guard` and every resource in `resource_guard` (`guards.py`); they turn errors into results.
- The core validates input (ids, size limits); pass user input straight to it and never skip that.
- List results come back as one content block per item. In tests, do not name a helper argument `name` (it collides with tool arguments).
- The tool list is part of the `INSTRUCTIONS` text: update both together, plus `PLAN.md`.
- `.mcp.json` at the repo root registers `uv run nestml-mcp-server`; restart the MCP server after code changes.
