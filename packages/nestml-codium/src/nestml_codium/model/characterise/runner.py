"""Run the characterisation worker: one process per call (killed, with its process group, on timeout or when nobody
listens any more), one at a time, and every finished part of a result kept by the hash of the code and the settings that
part depends on.

A request names the parts it wants (all of them, or only some). The ones that were made before are served from memory or
from the files and the worker makes the others only: changing one setting makes again just the figures that depend on
it. The code that NESTML generates for a model is kept too, so a run of one part does not wait for NESTML again.

``stream`` yields the events of the worker (see ``events.py``) as they come, so that the quick figures can be shown
while the slow one is still being made; ``run`` adds them up. A finished result is kept in memory and, when there is
a store, in a file. A listener that stops (the generator is closed) stops the worker: switching to another model
cancels the run.
"""

from __future__ import annotations

import os
import sys
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any

from nestml_codium.model.characterise.events import events_of, fresh, merge, notes_for, part_done
from nestml_codium.model.characterise.generated import GeneratedCode, text_key
from nestml_codium.model.characterise.options import panel_options, parse_options, parse_parts
from nestml_codium.model.characterise.part_cache import PartCache
from nestml_codium.model.characterise.partial import LONG_PARTS, PARTIAL, SCREEN_PANEL, partials, unfinished_panels
from nestml_codium.model.characterise.run_stream import RunStream
from nestml_codium.model.characterise.slots import Slots
from nestml_codium.model.characterise.store import ResultStore
from nestml_codium.model.characterise.version import nestml_version
from nestml_codium.model.characterise.worker_process import worker_events
from nestml_codium.model.validate.checker import ensure_checkable

TIMEOUT_S = 150  # the limit of a run whose options say nothing (the default of the setting `run_budget`)
CACHE_SIZE = 64  # parts in memory


class Characteriser:
    def __init__(
        self,
        python: str | None = None,
        timeout: float | None = None,
        cache_size: int = CACHE_SIZE,
        store: ResultStore | None = None,
        generated: Path | None = None,
        nestml: str | None = None,
        workers: int = 1,
    ) -> None:
        self._store = store  # finished parts as files: they outlive the server and the cache below
        self._code = GeneratedCode(generated)  # the generated code of the models, in folders
        self._python = python or os.environ.get("NESTML_PYTHON") or sys.executable
        self._nestml = nestml  # the version of NESTML for the keys of kept parts; None: ask the interpreter, once
        self._timeout = timeout  # a fixed limit that overrides the setting `run_budget` (for tests); None: the setting
        self._parts = PartCache(store, self._version, cache_size)  # the parts that were made before
        self._slots = Slots(workers)  # a few at a time (each keeps a CPU busy for seconds), one for each model text

    # -- what is asked ----------------------------------------------------
    def stored(self, code: str, options: object = None, parts: object = None) -> dict | None:
        """The result of an earlier run of this text with these settings, for the *parts* asked for (None: all), or None
        when some of them is missing. It never starts a run."""
        ensure_checkable(code)
        effective = parse_options(options)
        wanted = parse_parts(parts)
        known = self._parts.lookup("verdict", code, {})
        if known is not None:
            return {**fresh(), **known, "cached": True}
        if self._parts.lookup("meta", code, effective) is None or not all(
            self._has(part, code, effective) for part in wanted
        ):
            return None
        result = fresh()
        for event in self._served(code, effective, wanted) or []:
            merge(result, event)
        return {**result, "cached": True}

    def run(self, code: str, options: object = None, parts: object = None) -> dict:
        """The whole result: the events of ``stream`` added up."""
        result = fresh()
        for event in self.stream(code, options, parts):
            merge(result, event)
        return result

    def stream(self, code: str, options: object = None, parts: object = None) -> RunStream:
        """The events of the characterisation as they come: what was made before at once, the rest as it is made.
        *parts* are the parts wanted (None: all). The text, the settings and the parts are checked now; ``cancel()`` on
        the result, from any thread, stops the run."""
        ensure_checkable(code)
        effective = parse_options(options)  # raises ValueError for a bad setting, before any process starts
        wanted = parse_parts(parts)
        return RunStream(lambda state: self._stream(code, effective, wanted, state))

    def _limit(self, options: object) -> float:
        """The seconds a run may take: the setting of the run, unless the runner was made with a fixed limit."""
        if self._timeout is not None:
            return self._timeout
        value = options.get("run_budget") if isinstance(options, dict) else None
        return float(value) if isinstance(value, int | float) else float(TIMEOUT_S)

    # -- the parts that are kept -------------------------------------------
    def _version(self) -> str:
        if self._nestml is None:
            self._nestml = nestml_version(self._python)
        return self._nestml

    def _served(self, code: str, effective: dict, parts: list[str]) -> Iterator[dict] | None:
        """The events of the parts that are kept (the facts first), or None when the facts are not."""
        meta = self._parts.lookup("meta", code, effective)
        if meta is None:
            return None
        facts = {k: v for k, v in meta.items() if k != "findings"}
        events: list[dict] = [
            {"part": "verdict", "data": {"verdict": "ok", "detail": None, "findings": meta.get("findings", [])}},
            {"part": "meta", "data": {**facts, "options": effective}},
            {"part": "notes", "data": notes_for(facts, effective)},
        ]
        for part in parts:
            data = self._kept_panels(code, effective) if part == "screen" else self._parts.lookup(part, code, effective)
            if data is not None or part in ("pulse", "ramp", "noise", "fi") and facts.get("current") is None:
                events.extend(events_of(part, data))
        return iter(events)

    # -- the run ----------------------------------------------------------
    def _stream(self, code: str, effective: dict, parts: list[str], state: dict) -> Iterator[dict]:
        started = time.monotonic()
        known = self._parts.lookup("verdict", code, {})  # a model that cannot be simulated: said before, said again
        if known is not None:
            yield {"part": "verdict", "data": known}
            yield {"part": "meta", "data": {"duration_s": 0.0, "cached": True}}
            return
        served = self._served(code, effective, parts)
        missing = [p for p in parts if served is None or not self._has(p, code, effective)]
        if served is not None:
            yield from served
            if not missing or (
                missing
                and all(p in ("pulse", "ramp", "noise", "fi") for p in missing)
                and self._no_current(code, effective)
            ):
                yield {"part": "meta", "data": {"duration_s": round(time.monotonic() - started, 1), "cached": True}}
                return
        text = text_key(code)
        if not self._slots.acquire(
            text, lambda: bool(state.get("cancelled"))
        ):  # waiting for its turn: cancelling ends it
            return
        result = fresh()
        seen: set[str] = set()
        have_facts = served is not None
        try:
            self._code.touch(code)
            complete = False
            for event in self._events(code, effective, missing, state):
                part = event.get("part")
                if part == "end":
                    complete = True
                    continue
                merge(result, event)
                seen.add(part)
                self._keep_what_is_done(code, effective, result, seen, event)
                if part in ("meta", "verdict", "notes") and have_facts and part != "verdict":
                    continue  # the facts and the notes were sent already, from what was kept
                if part == "verdict" and have_facts and event["data"].get("verdict") == "ok":
                    continue
                yield event
            if complete and result["verdict"] != "ok":
                self._parts.keep("verdict", code, effective, {k: result[k] for k in ("verdict", "detail", "findings")})
            if state.get("cancelled"):
                return  # nobody is listening: no time to report
            yield {"part": "meta", "data": {"duration_s": round(time.monotonic() - started, 1), "cached": False}}
        finally:
            self._keep_partial(code, effective, result, missing, seen)
            self._slots.release(text)
            if self._slots.idle:  # the code of a model that another run is using is not removed under it
                self._code.prune()

    def _resume(self, code: str, effective: dict, parts: list[str]) -> dict[str, Any]:
        """What the figures that are asked for had made when they were stopped (same settings), for the worker."""
        found = {p: self._parts.lookup(PARTIAL + p, code, effective) for p in parts if p in LONG_PARTS}
        found = {p: data for p, data in found.items() if data is not None}
        if "screen" in parts:  # by the index of the panel, as text (it goes to the worker as JSON)
            stopped = {}
            for i in self._missing_panels(code, effective):
                panel = panel_options(effective, effective["screens"][i])
                data = self._parts.lookup(PARTIAL + SCREEN_PANEL, code, panel)
                if data is not None:
                    stopped[str(i)] = data
            if stopped:
                found["screen"] = stopped
        return found

    def _keep_partial(self, code: str, effective: dict, result: dict, parts: list[str], seen: set[str]) -> None:
        """The points of a long figure that was begun and is not whole: the next run goes on from them."""
        for part, data in partials(result, parts, seen).items():
            self._parts.keep(PARTIAL + part, code, effective, data)
        for index, panel in unfinished_panels(result).items():
            self._parts.keep(PARTIAL + SCREEN_PANEL, code, panel_options(effective, effective["screens"][index]), panel)

    def _no_current(self, code: str, effective: dict) -> bool:
        meta = self._parts.lookup("meta", code, effective)
        return meta is not None and meta.get("current") is None

    def _keep_what_is_done(self, code: str, effective: dict, result: dict, seen: set[str], event: dict) -> None:
        """Keep a part as soon as it is all there (the curves, when their last point has come)."""
        part = event.get("part")
        if part == "meta":
            findings = result.get("findings", [])
            self._parts.keep(
                "meta",
                code,
                effective,
                {**{k: v for k, v in event["data"].items() if k != "options"}, "findings": findings},
            )
        elif part in ("psp", "train", "mix", "pulse", "ramp", "noise"):
            self._parts.keep(part, code, effective, result[part])
        elif part == "screen":  # a panel is kept as soon as it is whole, on its own
            panel = event["data"]["panel"]
            if not panel.get("incomplete"):
                index = event["data"]["index"]
                self._parts.keep(SCREEN_PANEL, code, panel_options(effective, effective["screens"][index]), panel)
        elif part in ("sweep_plan", "sweep_point") and part_done(result, "sweep", seen):
            self._parts.keep("sweep", code, effective, result["sweep"])
        elif part in ("fi_plan", "fi_point") and part_done(result, "fi", seen):
            self._parts.keep("fi", code, effective, result["fi"])

    # -- the panels of the parameter screen: each is kept on its own ----------------
    def _kept_panels(self, code: str, effective: dict) -> list[dict | None]:
        """The panels of the screen that were made before (None for one that was not), in order."""
        return [
            self._parts.lookup(SCREEN_PANEL, code, panel_options(effective, panel)) for panel in effective["screens"]
        ]

    def _missing_panels(self, code: str, effective: dict) -> list[int]:
        return [i for i, data in enumerate(self._kept_panels(code, effective)) if data is None]

    def _has(self, part: str, code: str, effective: dict) -> bool:
        """Whether a part was made before (the screen: every panel of it)."""
        if part == "screen":
            return not self._missing_panels(code, effective)
        return self._parts.lookup(part, code, effective) is not None

    def _events(self, code: str, options: dict, parts: list[str], state: dict) -> Iterator[dict]:
        """The events of one worker process, and ``end`` when it finished by itself. Closing this stops the worker."""
        folder = self._code.folder(code)
        request = {
            "code": code,
            "options": options,
            "parts": parts,
            "cache": str(folder) if folder else None,
            "resume": self._resume(code, options, parts),
            "panels": self._missing_panels(code, options) if "screen" in parts else None,
        }
        return worker_events(self._python, request, self._limit(options), state)
