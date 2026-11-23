"""NESTML MCP server (stdio). Thin glue over nestml-codium."""

from __future__ import annotations

from mcp.server.mcpserver import MCPServer
from nestml_codium.wiring import build_parts
from nestml_codium.workbench.launcher import WorkbenchLauncher

from nestml_mcp_server import prompt_texts
from nestml_mcp_server.server_docs import register_docs
from nestml_mcp_server.server_library import register_library
from nestml_mcp_server.server_models import register_models
from nestml_mcp_server.server_workbench import register_workbench

INSTRUCTIONS = """NESTML Codium: write, check and edit NESTML (.nestml) neuron and synapse models.
Start with get_nestml_environment: it says whether NESTML is usable and how many models exist.
Workflow: draft code, run check_code until `ok` is true, then check_generation, then save_model (a new version
each time; pass base_version to avoid overwriting concurrent edits). check_generation is slower (seconds): it asks
NESTML to generate code and finds errors check_code cannot, such as ODE unit mismatches. Its verdict
`inconclusive` means the Python target failed, which is common for valid models and is not an error in the model.
Use search_syntax for keywords, blocks, units and built-ins. fetch_model_library downloads the official NESTML
models from GitHub once; then browse them with list_library_models / get_library_model and copy one into the
workspace with import_library_model. fetch_model_docs downloads the model docs and the language reference as
Markdown; read them as resources: nestml://docs/models, nestml://docs/models/{name}, nestml://docs/functions (the
predefined functions), nestml://docs/language, nestml://spec (the machine-readable language spec: keywords, functions
with parameter and return types, variables, units; nestml://spec/{section} for one part), nestml://library and
nestml://library/{kind}/{name}.
edit_model opens the browser editor for the user; get_ui_state shows what they are looking at."""


def create_server(workspace_dir=None, library_dir=None, getter=None) -> MCPServer:
    extra = {"getter": getter} if getter is not None else {}  # tests inject a fake downloader
    parts = build_parts(workspace_dir, library_dir=library_dir, **extra)
    launcher = WorkbenchLauncher(parts.core)
    mcp = MCPServer("nestml", instructions=INSTRUCTIONS)
    register_models(mcp, parts.core)
    register_library(mcp, parts.core)
    register_docs(mcp, parts.core)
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
