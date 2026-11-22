"""NESTML MCP server (stdio). Thin glue over nestml-codium."""

from __future__ import annotations

from mcp.server.mcpserver import MCPServer
from nestml_codium.wiring import build_parts
from nestml_codium.workbench.launcher import WorkbenchLauncher

from nestml_mcp_server import prompt_texts
from nestml_mcp_server.server_models import register_models
from nestml_mcp_server.server_workbench import register_workbench

INSTRUCTIONS = """NESTML Codium: write, check and edit NESTML (.nestml) neuron and synapse models.
Workflow: draft code, run check_code until `ok` is true, then save_model (a new version each time; pass
base_version to avoid overwriting concurrent edits). Use search_syntax for keywords, blocks, units and
built-ins. edit_model opens the browser editor for the user; get_ui_state shows what they are looking at."""


def create_server(workspace_dir=None) -> MCPServer:
    parts = build_parts(workspace_dir)
    launcher = WorkbenchLauncher(parts.core)
    mcp = MCPServer("nestml", instructions=INSTRUCTIONS)
    register_models(mcp, parts.core)
    register_workbench(mcp, parts.core, launcher)

    @mcp.prompt()
    def write_neuron(description: str) -> str:
        """Draft a NESTML neuron model from a description."""
        return prompt_texts.write_neuron_text(description)

    @mcp.prompt()
    def debug_model(model_id: str, error: str = "") -> str:
        """Debug a saved NESTML model."""
        return prompt_texts.debug_model_text(model_id, error)

    return mcp


def main() -> None:
    create_server().run()


if __name__ == "__main__":
    main()
