"""Editor tools: open the browser workbench and report what the user currently sees."""

from __future__ import annotations

from mcp.server.mcpserver import MCPServer
from nestml_codium.workbench.core import WorkbenchCore
from nestml_codium.workbench.launcher import WorkbenchLauncher

from nestml_mcp_server.guards import tool_guard


def register_workbench(mcp: MCPServer, core: WorkbenchCore, launcher: WorkbenchLauncher) -> None:
    @mcp.tool()
    @tool_guard
    def edit_model(model_id: str | None = None, version: int | None = None) -> dict:
        """Open the NESTML Codium editor in the user's browser and return its loopback link.

        With model_id the editor opens that model (latest version unless version is given).
        """
        if model_id is not None:
            core.model(model_id, version)  # raises ValueError for unknown model or version
        return {"shown": "link", "url": launcher.link(model_id, version)}

    @mcp.tool()
    @tool_guard
    def get_nestml_environment() -> dict:
        """Describe the setup. Call this first.

        Returns: nestml (installed version, the Python it runs in, `ready`, and a `problem` text if it cannot be
        used, in which case check_code will fail), workspace and library (folder and how many models each holds),
        validator (whether its worker is running), limits (largest code accepted), and editor (whether the browser
        editor is running). An empty library means fetch_model_library has not been run yet.
        """
        return {**core.environment(), "editor": {"running": launcher.running}}

    @mcp.tool()
    @tool_guard
    def get_ui_state() -> dict:
        """What the user currently has open in the editor: model_id, version, cursor_line, selection."""
        return core.ui_state
