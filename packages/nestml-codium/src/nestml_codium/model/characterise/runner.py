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
import threading
import time
from collections import OrderedDict
from collections.abc import Iterator
from pathlib import Path
from typing import Any

from nestml_codium.model.characterise.events import events_of, fresh, merge, notes_for, part_done
from nestml_codium.model.characterise.generated import GeneratedCode, text_key
from nestml_codium.model.characterise.options import parse_options, parse_parts, part_options
from nestml_codium.model.characterise.partial import LONG_PARTS, PARTIAL, partials
from nestml_codium.model.characterise.run_stream import RunStream
from nestml_codium.model.characterise.slots import Slots
from nestml_codium.model.characterise.store import ResultStore, part_key
from nestml_codium.model.characterise.version import ENGINE, nestml_version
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
        self._cache_size = cache_size
        self._cache: OrderedDict[str, dict] = OrderedDict()
        self._cache_lock = threading.Lock()
        self._slots = Slots(workers)  # a few at a time (each keeps a CPU busy for seconds), one for each model text

    # -- what is asked ----------------------------------------------------
    def stored(self, code: str, options: object = None, parts: object = None) -> dict | None:
        """The result of an earlier run of this text with these settings, for the *parts* asked for (None: all), or None
        when some of them is missing. It never starts a run."""
        ensure_checkable(code)
        effective = parse_options(options)
        wanted = parse_parts(parts)
        known = self._lookup("verdict", code, {})
        if known is not None:
            return {**fresh(), **known, "cached": True}
        if self._lookup("meta", code, effective) is None or any(
            self._lookup(part, code, effective) is None for part in wanted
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
    def _key(self, part: str, code: str, effective: dict) -> str:
        options = {} if part == "verdict" else part_options(part.removeprefix(PARTIAL), effective)
        if self._store is not None:  # what is kept in files outlives the server, and NESTML may have changed since
            options = {**options, "nestml": self._version(), "engine": ENGINE}
        return part_key(code, part, options)

    def _version(self) -> str:
        if self._nestml is None:
            self._nestml = nestml_version(self._python)
        return self._nestml

    def _lookup(self, part: str, code: str, effective: dict) -> Any:
        """A part that was made before (memory, then the files), or None."""
        key = self._key(part, code, effective)
        with self._cache_lock:
            if key in self._cache:
                self._cache.move_to_end(key)
                return self._cache[key]["data"]
        found = self._store.get(key) if self._store is not None else None
        if found is None or found.get("part") != part or "data" not in found:
            return None
        self._remember(key, found)
        return found["data"]

    def _remember(self, key: str, record: dict) -> None:
        with self._cache_lock:
            self._cache[key] = record
            while len(self._cache) > self._cache_size:
                self._cache.popitem(last=False)

    def _keep(self, part: str, code: str, effective: dict, data: Any) -> None:
        key = self._key(part, code, effective)
        record = {"part": part, "data": data}
        self._remember(key, record)
        if self._store is not None:
            self._store.put(key, record)

    def _served(self, code: str, effective: dict, parts: list[str]) -> Iterator[dict] | None:
        """The events of the parts that are kept (the facts first), or None when the facts are not."""
        meta = self._lookup("meta", code, effective)
        if meta is None:
            return None
        facts = {k: v for k, v in meta.items() if k != "findings"}
        events: list[dict] = [
            {"part": "verdict", "data": {"verdict": "ok", "detail": None, "findings": meta.get("findings", [])}},
            {"part": "meta", "data": {**facts, "options": effective}},
            {"part": "notes", "data": notes_for(facts, effective)},
        ]
        for part in parts:
            data = self._lookup(part, code, effective)
            if data is not None or part in ("pulse", "ramp", "noise", "fi") and facts.get("current") is None:
                events.extend(events_of(part, data))
        return iter(events)

    # -- the run ----------------------------------------------------------
    def _stream(self, code: str, effective: dict, parts: list[str], state: dict) -> Iterator[dict]:
        started = time.monotonic()
        known = self._lookup("verdict", code, {})  # a model that cannot be simulated: said before, said again
        if known is not None:
            yield {"part": "verdict", "data": known}
            yield {"part": "meta", "data": {"duration_s": 0.0, "cached": True}}
            return
        served = self._served(code, effective, parts)
        missing = [p for p in parts if served is None or self._lookup(p, code, effective) is None]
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
                self._keep("verdict", code, effective, {k: result[k] for k in ("verdict", "detail", "findings")})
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
        found = {p: self._lookup(PARTIAL + p, code, effective) for p in parts if p in LONG_PARTS}
        return {p: data for p, data in found.items() if data is not None}

    def _keep_partial(self, code: str, effective: dict, result: dict, parts: list[str], seen: set[str]) -> None:
        """The points of a long figure that was begun and is not whole: the next run goes on from them."""
        for part, data in partials(result, parts, seen).items():
            self._keep(PARTIAL + part, code, effective, data)

    def _no_current(self, code: str, effective: dict) -> bool:
        meta = self._lookup("meta", code, effective)
        return meta is not None and meta.get("current") is None

    def _keep_what_is_done(self, code: str, effective: dict, result: dict, seen: set[str], event: dict) -> None:
        """Keep a part as soon as it is all there (the curves, when their last point has come)."""
        part = event.get("part")
        if part == "meta":
            findings = result.get("findings", [])
            self._keep(
                "meta",
                code,
                effective,
                {**{k: v for k, v in event["data"].items() if k != "options"}, "findings": findings},
            )
        elif (
            part in ("psp", "train", "pulse", "ramp", "noise") or part == "screen" and part_done(result, "screen", seen)
        ):
            self._keep(part, code, effective, result[part])
        elif part in ("sweep_plan", "sweep_point") and part_done(result, "sweep", seen):
            self._keep("sweep", code, effective, result["sweep"])
        elif part in ("fi_plan", "fi_point") and part_done(result, "fi", seen):
            self._keep("fi", code, effective, result["fi"])

    def _events(self, code: str, options: dict, parts: list[str], state: dict) -> Iterator[dict]:
        """The events of one worker process, and ``end`` when it finished by itself. Closing this stops the worker."""
        folder = self._code.folder(code)
        request = {
            "code": code,
            "options": options,
            "parts": parts,
            "cache": str(folder) if folder else None,
            "resume": self._resume(code, options, parts),
        }
        return worker_events(self._python, request, self._limit(options), state)
