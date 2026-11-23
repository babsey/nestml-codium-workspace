"""Resources for the NESTML docs and the model library, plus the tool that downloads the docs."""

from __future__ import annotations

from mcp.server.mcpserver import MCPServer
from nestml_codium.workbench.core import WorkbenchCore

from nestml_mcp_server.guards import resource_guard, tool_guard


def register_docs(mcp: MCPServer, core: WorkbenchCore) -> None:
    @mcp.tool()
    @tool_guard
    def fetch_model_docs(ref: str | None = None) -> dict:
        """Download the NESTML model docs and language reference (github.com/nest/nestml, doc/) as Markdown.

        Makes network requests to GitHub and replaces earlier copies. ref is a git tag or branch (default: the
        release matching the installed NESTML). Read the result through the nestml://docs/... resources.
        """
        return core.fetch_docs(ref)

    @mcp.resource("nestml://docs/models", mime_type="application/json")
    @resource_guard
    def docs_resource() -> list[dict]:
        """Downloaded NESTML model docs (name, size). Empty until fetch_model_docs has run."""
        return core.docs()

    @mcp.resource("nestml://docs/models/{name}", mime_type="text/markdown")
    @resource_guard
    def doc_resource(name: str) -> str:
        """Markdown doc of one NESTML model, for example iaf_psc_delta_neuron."""
        return core.doc(name)["markdown"]

    @mcp.resource("nestml://docs/functions", mime_type="text/markdown")
    @resource_guard
    def functions_resource() -> str:
        """NESTML functions: user-defined and predefined functions, predefined variables and constants, print."""
        return core.reference("functions")["markdown"]

    @mcp.resource("nestml://docs/language", mime_type="text/markdown")
    @resource_guard
    def language_resource() -> str:
        """The whole NESTML language reference (types, units, blocks, equations, input and output)."""
        return core.reference("language")["markdown"]
