"""Model library tools: fetch the official NESTML models from GitHub into the shared folder, browse, import."""

from __future__ import annotations

from mcp.server.mcpserver import MCPServer
from nestml_codium.workbench.core import WorkbenchCore

from nestml_mcp_server.guards import resource_guard, tool_guard


def register_library(mcp: MCPServer, core: WorkbenchCore) -> None:
    @mcp.tool()
    @tool_guard
    def fetch_model_library(ref: str | None = None, kinds: list[str] | None = None) -> dict:
        """Download the official NESTML models (github.com/nest/nestml, folder models/) to the shared folder.

        Makes network requests to GitHub and replaces earlier copies of the same models. ref is a git tag or
        branch (default: the release matching the installed NESTML). kinds limits the download, for example
        ["neurons"]; default is neurons and synapses. Returns what was saved, skipped and failed.
        """
        return core.fetch_library(ref, kinds)

    @mcp.tool()
    @tool_guard
    def list_library_models(kind: str | None = None) -> list[dict]:
        """List library models already downloaded (kind, name, size). Empty until fetch_model_library has run."""
        return core.library(kind)

    @mcp.tool()
    @tool_guard
    def get_library_model(kind: str, name: str) -> dict:
        """Read the source of a downloaded library model, for example kind="neurons", name="iaf_psc_delta_neuron"."""
        return core.library_model(kind, name)

    @mcp.tool()
    @tool_guard
    def import_library_model(kind: str, name: str, model_id: str | None = None) -> dict:
        """Copy a library model into the editable workspace as a new version (model_id defaults to its name)."""
        return core.import_library_model(kind, name, model_id)

    @mcp.resource("nestml://library", mime_type="application/json")
    @resource_guard
    def library_resource() -> list[dict]:
        """Downloaded library models (kind, name, size). Empty until fetch_model_library has run."""
        return core.library()

    @mcp.resource("nestml://library/{kind}/{name}", mime_type="text/plain")
    @resource_guard
    def library_model_resource(kind: str, name: str) -> str:
        """Source of a downloaded library model, for example neurons/iaf_psc_delta_neuron."""
        return core.library_model(kind, name)["code"]
