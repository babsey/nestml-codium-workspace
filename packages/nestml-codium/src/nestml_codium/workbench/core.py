"""WorkbenchCore: the one service object shared by the HTTP API and the MCP server."""

from __future__ import annotations

from nestml_codium.core.findings import Finding, has_errors
from nestml_codium.core.workspace import Workspace
from nestml_codium.knowledge.completions import complete, hover
from nestml_codium.validate.checker import check_code

UI_STATE_KEYS = ("model_id", "version", "cursor_line", "selection")


class WorkbenchCore:
    def __init__(self, workspace: Workspace, python: str | None = None) -> None:
        self.workspace = workspace
        self.python = python
        self.ui_state: dict = {}
        self._validated: dict[tuple[str, int], bool] = {}

    # -- reads -----------------------------------------------------------
    def models(self) -> list[dict]:
        return self.workspace.list_models()

    def model(self, model_id: str, version: int | None = None) -> dict:
        n, code = self.workspace.read(model_id, version)
        return {"id": model_id, "version": n, "code": code, "validated": self._validated.get((model_id, n), False)}

    def versions(self, model_id: str, diff: bool = False) -> list[dict]:
        vs = self.workspace.versions(model_id)
        out = []
        for i, n in enumerate(vs):
            item = {"version": n, "validated": self._validated.get((model_id, n), False)}
            if diff and i > 0:
                item["diff"] = self.workspace.diff(model_id, vs[i - 1], n)
            out.append(item)
        return out

    # -- checks ----------------------------------------------------------
    def check(self, code: str) -> list[Finding]:
        return check_code(code, self.python)

    def validate(self, model_id: str, version: int | None = None) -> dict:
        n, code = self.workspace.read(model_id, version)
        findings = self.check(code)
        ok = not has_errors(findings)
        self._validated[(model_id, n)] = ok
        return {"id": model_id, "version": n, "ok": ok, "findings": [f.to_dict() for f in findings]}

    # -- writes ----------------------------------------------------------
    def save(self, model_id: str, code: str, base_version: int | None = None) -> dict:
        saved = self.workspace.save(model_id, code, base_version)
        return {"id": saved.model_id, "version": saved.version}

    # -- editor helpers --------------------------------------------------
    def completions(self, prefix: str) -> list[dict]:
        return complete(prefix)

    def hover(self, word: str) -> str | None:
        return hover(word)

    def set_ui_state(self, state: dict) -> None:
        if not isinstance(state, dict):
            raise ValueError("state must be an object")
        self.ui_state = {k: state[k] for k in UI_STATE_KEYS if k in state}
