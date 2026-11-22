"""Model tools and resources: list, read, save, check, validate, version history."""

from __future__ import annotations

from mcp.server.mcpserver import MCPServer
from nestml_codium.knowledge.completions import complete, hover
from nestml_codium.workbench.core import WorkbenchCore

from nestml_mcp_server.guards import resource_guard, tool_guard


def register_models(mcp: MCPServer, core: WorkbenchCore) -> None:
    @mcp.tool()
    @tool_guard
    def list_models() -> list[dict]:
        """List saved NESTML models with their latest version number."""
        return core.models()

    @mcp.tool()
    @tool_guard
    def get_model(model_id: str, version: int | None = None) -> dict:
        """Read a model's NESTML source. version defaults to the latest."""
        return core.model(model_id, version)

    @mcp.tool()
    @tool_guard
    def save_model(model_id: str, code: str, base_version: int | None = None) -> dict:
        """Save code as a NEW version of model_id (never overwrites).

        Pass base_version (the version you edited from) so a concurrent change is refused with a diff.
        Run check_code first; saving does not validate.
        """
        return core.save(model_id, code, base_version)

    @mcp.tool()
    @tool_guard
    def check_code(code: str) -> dict:
        """Parse and semantically check unsaved NESTML code. Nothing is stored.

        Returns findings with severity, code, message, line and column (1-based lines).
        """
        findings = [f.to_dict() for f in core.check(code)]
        return {"ok": not any(f["severity"] == "error" for f in findings), "findings": findings}

    @mcp.tool()
    @tool_guard
    def validate_model(model_id: str, version: int | None = None) -> dict:
        """Check a saved model version and remember whether it is valid."""
        return core.validate(model_id, version)

    @mcp.tool()
    @tool_guard
    def list_model_versions(model_id: str, diff: bool = False) -> list[dict]:
        """List versions of a model; diff=True adds the change from the previous version."""
        return core.versions(model_id, diff)

    @mcp.tool()
    @tool_guard
    def search_syntax(query: str = "") -> list[dict]:
        """Look up NESTML keywords, blocks, types, units and built-in functions by name prefix."""
        items = complete(query)
        return [{**i, "doc": hover(i["label"])} for i in items]

    @mcp.resource("nestml://models", mime_type="application/json")
    @resource_guard
    def models_resource() -> list[dict]:
        """All models and their latest versions."""
        return core.models()

    @mcp.resource("nestml://models/{model_id}", mime_type="text/plain")
    @resource_guard
    def model_resource(model_id: str) -> str:
        """Latest source of a model."""
        return core.model(model_id)["code"]

    @mcp.resource("nestml://models/{model_id}/versions/{version}", mime_type="text/plain")
    @resource_guard
    def model_version_resource(model_id: str, version: str) -> str:
        """Source of a specific model version."""
        if not version.isdigit():
            raise ValueError("version must be a positive integer")
        return core.model(model_id, int(version))["code"]
