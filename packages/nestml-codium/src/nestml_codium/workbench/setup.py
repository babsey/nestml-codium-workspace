"""What the settings dialog tells the user: is NESTML usable, are the docs and the library fetched, where are the files.

The report is plain facts from the interpreter, the folders and the settings file; a missing thing is said as missing,
never guessed. It also starts and watches the fetches of the docs and the library, so the page can offer a button each,
and saves the few settings a page may change (``settings_edit``). Nothing here takes a path from the page except to
write the settings file after ``settings_edit`` has checked it, and nothing runs a model.
"""

from __future__ import annotations

from collections import Counter
from typing import TYPE_CHECKING

from nestml_codium.knowledge.docs_fetch import list_docs
from nestml_codium.knowledge.models_fetch import default_ref, list_library
from nestml_codium.workbench import settings_edit
from nestml_codium.workbench.environment import MIN_NESTML, probe_nestml
from nestml_codium.workbench.fetch_job import FetchJob
from nestml_codium.workbench.settings import Resolved

if TYPE_CHECKING:
    from nestml_codium.workbench.core import WorkbenchCore

FETCHES = ("docs", "library")
MAX_LOG_ITEMS = 12  # failures named in the log


class Setup:
    def __init__(self, core: WorkbenchCore, settings: Resolved | None = None) -> None:
        self.core = core
        self.settings = settings  # None: not the stand-alone app (a test, the MCP server): nothing to edit
        self._version: str | None = None  # the NESTML version found by the last report: the release to fetch
        self.jobs = {"docs": FetchJob("docs", self._fetch_docs), "library": FetchJob("library", self._fetch_library)}

    # -- the report ---------------------------------------------------------
    def report(self) -> dict:
        """The engine, the docs and the library, each with ``ok`` and a message. ``attention`` is true when NESTML
        itself cannot be used: nothing works then. Docs or a library that are not fetched only leave things out."""
        engine = self._engine()
        return {
            "attention": not engine["ok"],
            "engine": engine,
            "docs": self._docs(),
            "library": self._library(),
            "locations": self.settings.locations() if self.settings else None,
        }

    def _engine(self) -> dict:
        python = self.core.validator.status()["python"]
        probe = probe_nestml(python)
        self._version = probe["version"]
        minimum = ".".join(map(str, MIN_NESTML))
        ready, supported = bool(probe["ready"]), probe["supported"]
        if not ready:
            message = (
                f"NESTML cannot be used with this Python: {probe['problem']}. Set NESTML_PYTHON (or `nestml_python` "
                "in the settings file) to the interpreter that has NESTML."
            )
        elif supported is False:
            message = probe["warning"] or f"NESTML {probe['version']} is older than {minimum}."
        else:
            message = f"NESTML {probe['version']}."
        source = (self.settings.sources["nestml_python"] if self.settings else None) or "default"
        return {
            "ok": ready and supported is not False,
            "python": python,
            "version": probe["version"],
            "ready": ready,
            "supported": supported,
            "minimum": minimum,
            "source": source,
            "message": message,
        }

    def _docs(self) -> dict:
        folder = self.core.docs_dir
        docs = list_docs(folder) if folder.is_dir() else []
        reference = [name for name in ("language", "functions") if (folder / f"{name}.md").is_file()]
        if not docs:
            return {
                "ok": False,
                "folder": str(folder),
                "models": 0,
                "reference": reference,
                "message": "The docs are not fetched. Agents read the model descriptions and the language "
                "reference from them (through the MCP server). The button fetches them.",
            }
        return {
            "ok": True,
            "folder": str(folder),
            "models": len(docs),
            "reference": reference,
            "message": f"{len(docs)} model docs"
            + (" and the language reference" if len(reference) == 2 else " (the language reference is missing)")
            + ".",
        }

    def _library(self) -> dict:
        folder = self.core.library_dir
        items = list_library(folder) if folder.is_dir() else []
        by_kind = dict(sorted(Counter(item["kind"] for item in items).items()))
        if not items:
            return {
                "ok": False,
                "folder": str(folder),
                "total": 0,
                "by_kind": {},
                "message": "The library is empty: the Library panel and dialog have no models to load. "
                "The button fetches the NESTML models from GitHub.",
            }
        kinds = ", ".join(f"{n} {kind}" for kind, n in by_kind.items())
        return {"ok": True, "folder": str(folder), "total": len(items), "by_kind": by_kind, "message": f"{kinds}."}

    # -- the settings file ----------------------------------------------------
    def save_settings(self, changes: object) -> dict:
        """Write the port and folders the page may set; ValueError for anything else. They apply at the next start: the
        answer says so and holds what the file now contains."""
        if self.settings is None or self.settings.file is None:
            raise ValueError("settings can only be changed in the stand-alone app")
        return {"saved": settings_edit.save(self.settings.file, changes), "restart_needed": True}

    # -- the fetches ------------------------------------------------------------
    def start_fetch(self, what: object) -> dict:
        """Start the fetch of the docs or the library: ValueError for another name, AlreadyRunning when it runs."""
        return self._job(what).start()

    def fetch_status(self, what: object) -> dict:
        return self._job(what).status()

    def _job(self, what: object) -> FetchJob:
        if what not in FETCHES:
            raise ValueError(f"fetch one of: {', '.join(FETCHES)}")
        return self.jobs[str(what)]

    def _ref(self) -> str:
        """The release of NESTML that the models and docs are fetched for: the one the engine has."""
        return f"v{self._version}" if self._version else default_ref()

    def _fetch_docs(self, log) -> dict:
        ref = self._ref()
        log(f"fetching the docs of NESTML {ref} into {self.core.docs_dir} …")
        result = self.core.fetch_docs(ref)
        log(f"done: {len(result['saved'])} model docs, reference: {', '.join(result['reference']) or 'none'}")
        for name, why in list(result["failed"].items())[:MAX_LOG_ITEMS]:
            log(f"not saved: {name}: {why}")
        return {"ref": ref, "saved": len(result["saved"]), "failed": len(result["failed"])}

    def _fetch_library(self, log) -> dict:
        ref = self._ref()
        log(f"fetching the models of NESTML {ref} into {self.core.library_dir} …")
        result = self.core.fetch_library(ref)
        log(f"done: {len(result['saved'])} models")
        for name, why in list(result["failed"].items())[:MAX_LOG_ITEMS]:
            log(f"not saved: {name}: {why}")
        return {"ref": ref, "saved": len(result["saved"]), "failed": len(result["failed"])}
