"""WorkbenchCore: the one service object shared by the HTTP API and the MCP server."""

from __future__ import annotations

from pathlib import Path

from nestml_codium.core.findings import Finding, has_errors
from nestml_codium.core.presets import Presets
from nestml_codium.core.workspace import Workspace, text_hash
from nestml_codium.knowledge.docs_fetch import default_docs_dir, fetch_docs, list_docs, read_doc, read_reference
from nestml_codium.knowledge.models_fetch import (
    Getter,
    default_library_dir,
    fetch_models,
    http_get,
    list_library,
    read_library_model,
)
from nestml_codium.model.characterise.options import parse_options
from nestml_codium.model.characterise.runner import Characteriser
from nestml_codium.model.characterise.store import ResultStore
from nestml_codium.model.spec.completions import complete, hover, vocabulary
from nestml_codium.model.spec.load import SECTIONS, load_best_spec
from nestml_codium.model.validate.checker import ensure_checkable
from nestml_codium.model.validate.generation import GenerationChecker
from nestml_codium.model.validate.warm import WarmValidator
from nestml_codium.workbench.environment import describe
from nestml_codium.workbench.settings import Resolved
from nestml_codium.workbench.setup import FETCHES, Setup

UI_STATE_KEYS = ("model_id", "version", "cursor_line", "selection")
WORKERS = 2  # characterisations that run at once (each is a process that keeps a CPU busy)


class WorkbenchCore:
    def __init__(
        self,
        workspace: Workspace,
        python: str | None = None,
        library_dir: Path | None = None,
        getter: Getter = http_get,
        docs_dir: Path | None = None,
        settings: Resolved | None = None,
    ) -> None:
        self.workspace = workspace
        self.presets = Presets(workspace)  # named sets of parameter values, beside each model
        self.python = python
        self.validator = WarmValidator(python)  # one long-lived pynestml process, started on first use
        self.generation = GenerationChecker(python)  # one process per call: generating code takes seconds
        # one process per call (it generates code, then simulates); finished results are files in the workspace
        runs = workspace.root / ".characterisation"
        self.characterise = Characteriser(
            python, store=ResultStore(runs), generated=runs / "generated", workers=WORKERS
        )
        self.library_dir = Path(library_dir) if library_dir else default_library_dir()
        # docs live beside an explicit library folder, so tests and custom setups stay in their own folder
        self.docs_dir = (
            Path(docs_dir) if docs_dir else (self.library_dir.parent / "docs" if library_dir else default_docs_dir())
        )
        self._getter = getter  # injectable so tests never touch the network
        self.setup = Setup(self, settings)  # the settings dialog: the report, the settings file, the fetches
        self.ui_state: dict = {}
        self._validated: dict[tuple[str, int], bool] = {}

    # -- reads -----------------------------------------------------------
    def models(self) -> list[dict]:
        """The workspace's models; ``validated`` says whether their latest version passed the check when saved."""
        return [
            {**m, "validated": self._validated.get((m["id"], m["latest"]), False)} for m in self.workspace.list_models()
        ]

    def model(self, model_id: str, version: int | None = None) -> dict:
        n, code = self.workspace.read(model_id, version)
        return {
            "id": model_id,
            "version": n,
            "code": code,
            "hash": text_hash(code),  # sent back with an overwriting Save: the text it was made from
            "validated": self._validated.get((model_id, n), False),
        }

    def versions(self, model_id: str, diff: bool = False) -> list[dict]:
        vs = self.workspace.versions(model_id)
        out = []
        for i, n in enumerate(vs):
            item = {"version": n, "validated": self._validated.get((model_id, n), False)}
            if diff and i > 0:
                item["diff"] = self.workspace.diff(model_id, vs[i - 1], n)
            out.append(item)
        return out

    # -- parameter presets -------------------------------------------------
    def list_presets(self, model_id: str) -> list[dict]:
        return self.presets.list(model_id)

    def save_preset(self, model_id: str, name: object, values: object, overwrite: bool = False) -> dict:
        return self.presets.save(model_id, name, values, overwrite)

    def delete_preset(self, model_id: str, name: object) -> dict:
        return self.presets.delete(model_id, name)

    # -- checks ----------------------------------------------------------
    def check(self, code: str) -> list[Finding]:
        return self.validator.check(code)

    def check_generation(self, code: str) -> dict:
        """Ask NESTML to generate code for the model: finds problems that ``check`` cannot see (slow, on demand)."""
        return self.generation.check(code)

    def generated_python(self, code: str) -> dict:
        """The Python code that NESTML generates for the model (the same generation as the check, and shared with its
        cache: asking for the code after a check costs nothing). ``files`` is empty when NESTML made none."""
        return self.generation.python(code)

    def characterisation(self, code: str, options: object = None) -> dict:
        """How the neuron behaves (synaptic response, current pulse, f-I curve), like NESTML's model pages."""
        return self.characterise.run(code, options)

    def characterisation_stream(self, code: str, options: object = None, parts: object = None):
        """The events of a characterisation as they come (what was made before at once, the quick figures first, the f-I
        curve a point at a time). *parts* names the parts wanted (None: all). The text, the settings and the parts are
        checked at once, before the first event; closing the stream stops the run."""
        ensure_checkable(code)
        parse_options(options)
        return self.characterise.stream(code, options, parts)

    def characterisation_stored(self, code: str, options: object = None, parts: object = None) -> dict | None:
        """The characterisation of this text from an earlier run (kept in files), for the *parts* asked for (None: all),
        or None: it never starts a run."""
        return self.characterise.stored(code, options, parts)

    def environment(self) -> dict:
        """What is installed and where things live (see ``workbench/environment.py``)."""
        return describe(self)

    def warm_up(self) -> None:
        """Start the validator in the background (the editor does this at startup)."""
        self.validator.warm_up()

    def close(self) -> None:
        self.validator.close()

    def validate(self, model_id: str, version: int | None = None) -> dict:
        n, code = self.workspace.read(model_id, version)
        findings = self.check(code)
        ok = not has_errors(findings)
        self._validated[(model_id, n)] = ok
        return {"id": model_id, "version": n, "ok": ok, "findings": [f.to_dict() for f in findings]}

    # -- writes ----------------------------------------------------------
    def save(
        self,
        model_id: str,
        code: str,
        base_version: int | None = None,
        overwrite: bool = False,
        base_hash: str | None = None,
    ) -> dict:
        """Store *code* as the next version; with *overwrite* (the editor's Save) rewrite the latest one instead."""
        if overwrite:
            if base_version is None:
                raise ValueError("overwrite needs base_version: the version you are editing")
            saved = self.workspace.overwrite(model_id, code, base_version, base_hash)
            self._validated.pop((model_id, saved.version), None)  # the text changed: the old check no longer holds
        else:
            saved = self.workspace.save(model_id, code, base_version)
        return {"id": saved.model_id, "version": saved.version}

    def delete(self, model_id: str, version: int | None = None) -> dict:
        """Delete a version or the whole model (moved to the workspace's ``.trash`` folder)."""
        result = self.workspace.delete(model_id, version)
        for key in [k for k in self._validated if k[0] == model_id and (version is None or k[1] == version)]:
            del self._validated[key]
        return result

    # -- model library (nest/nestml on GitHub, cached in the shared folder) ------
    def fetch_library(self, ref: str | None = None, kinds: list[str] | None = None) -> dict:
        return fetch_models(self.library_dir, ref, kinds, self._getter).to_dict()

    def library(self, kind: str | None = None) -> list[dict]:
        return list_library(self.library_dir, kind)

    def library_model(self, kind: str, name: str) -> dict:
        return {"kind": kind, "name": name, "code": read_library_model(kind, name, self.library_dir)}

    def import_library_model(self, kind: str, name: str, model_id: str | None = None) -> dict:
        """Copy a library model into the workspace as a new version (the library copy is untouched)."""
        code = read_library_model(kind, name, self.library_dir)
        return self.save(model_id or name, code)

    # -- the settings dialog -------------------------------------------------------
    def setup_report(self) -> dict:
        """The engine, the docs, the library and the files (a few seconds when the engine is another Python)."""
        return {**self.setup.report(), "fetches": {name: self.setup.fetch_status(name) for name in FETCHES}}

    def save_settings(self, changes: object) -> dict:
        return self.setup.save_settings(changes)

    def start_fetch(self, what: object) -> dict:
        return self.setup.start_fetch(what)

    def fetch_status(self, what: object) -> dict:
        return self.setup.fetch_status(what)

    # -- model docs (doc/models_library of nest/nestml as Markdown) -------------
    def fetch_docs(self, ref: str | None = None) -> dict:
        r = fetch_docs(self.docs_dir, ref, self._getter)
        return {
            "ref": r.ref,
            "dest": str(r.dest),
            "saved": r.saved,
            "skipped": r.skipped,
            "failed": r.failed,
            "reference": r.reference,
        }

    def docs(self) -> list[dict]:
        return list_docs(self.docs_dir)

    def reference(self, name: str) -> dict:
        return {"name": name, "markdown": read_reference(name, self.docs_dir)}

    def doc(self, name: str) -> dict:
        return {"name": name, "markdown": read_doc(name, self.docs_dir)}

    # -- editor helpers --------------------------------------------------
    def completions(self, prefix: str, types: list[str] | None = None) -> list[dict]:
        return complete(prefix, types=types)

    def spec(self, section: str | None = None) -> dict:
        """The language spec of the installed NESTML (see ``model/spec/``), whole or one section of it."""
        spec = load_best_spec()
        if section is None:
            return spec
        if section not in SECTIONS:
            raise ValueError(f"section must be one of: {', '.join(SECTIONS)}")
        return {"nestml_version": spec["nestml_version"], section: spec[section]}

    def vocabulary(self) -> dict:
        """What the editor's highlighter colours: blocks, keywords, types, boolean literals and common units."""
        return vocabulary()

    def hover(self, word: str) -> str | None:
        return hover(word)

    def set_ui_state(self, state: dict) -> None:
        if not isinstance(state, dict):
            raise ValueError("state must be an object")
        self.ui_state = {k: state[k] for k in UI_STATE_KEYS if k in state}
