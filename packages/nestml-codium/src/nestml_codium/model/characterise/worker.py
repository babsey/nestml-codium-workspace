"""One-shot worker: ``{"code", "options", "parts", "cache"}`` on stdin, one event (see ``events.py``) a line on stdout.

It asks NESTML for the pure-Python code of the model (as the generation check does), imports the neuron class and runs
the experiments of ``suite.py`` on it. Verdicts: ``ok``; ``model_errors`` (NESTML logged an error about the
model); ``cannot_simulate`` (no code, code that does not run, or no neuron class in it: the Python target does not
handle every model, and a synapse model has no neuron to drive); ``internal`` (the worker itself failed).

A fresh process per call, like the generation check: pynestml keeps global state, and the generated code is imported
into this process only, never into the server.
"""

from __future__ import annotations

import importlib
import json
import os
import re
import shutil
import sys
import tempfile
from collections.abc import Iterator
from pathlib import Path

from nestml_codium.model.characterise.events import fresh, merge
from nestml_codium.model.characterise.experiments import Model
from nestml_codium.model.characterise.options import parse_options, parse_parts
from nestml_codium.model.characterise.pinned import construct
from nestml_codium.model.characterise.suite import characterise_events
from nestml_codium.model.validate.generate_worker import MODEL_RE, classify
from nestml_codium.model.validate.worker import findings_from_log

# `self.P_.C_m = 250.  # type: pF`, and for a state kept in the solver's array
# `self.S_.ode_state[self.S_.ode_state_variable_name_to_index["V_m"]] = ...  # type: mV`
TYPE_COMMENT = re.compile(
    r"self\.(?:S_|P_)\.(\w+)\s*=.*#\s*type:\s*(.+?)\s*$"
    r"|ode_state_variable_name_to_index\[\"(\w+)\"\]\]\s*=.*#\s*type:\s*(.+?)\s*$",
    re.MULTILINE,
)
CONTINUOUS_PORT = re.compile(r"^\s*(\w+)\s*([^<\n]*?)\s*<-\s*continuous\b", re.MULTILINE)


def _verdict(verdict: str, detail: str | None = None, findings: list[dict] | None = None) -> dict:
    return {"part": "verdict", "data": {"verdict": verdict, "detail": detail, "findings": findings or []}}


PACKAGE = "characterise_out"  # the name of the generated package: the generated code imports itself by it
INFO = "info.json"  # beside it in the cache: what the generation found


def _generate(code: str, names: list[str], into: Path) -> tuple[dict | None, dict]:
    """Ask NESTML for the Python code of the model, into the folder *into* (which holds the package afterwards).

    Returns ``(None, info)`` when it worked and ``(verdict event, info)`` when it did not; the info is what was found
    (the findings, the model names): it is kept beside the code so that the next run need not generate it again."""
    from pynestml.frontend.pynestml_frontend import generate_python_standalone_target
    from pynestml.utils.logger import Logger

    source, target = into / "in", into / PACKAGE
    source.mkdir(parents=True)
    (source / "model.nestml").write_text(code, encoding="utf-8")
    detail = None
    try:
        generate_python_standalone_target(input_path=str(source), target_path=str(target), logging_level="WARNING")
    except BaseException as exc:  # noqa: BLE001 (incl. SystemExit: any failure of the generator is an outcome)
        detail = f"{type(exc).__name__}: {exc}"
    findings = findings_from_log(Logger.get_log())
    info = {"names": names, "findings": findings}
    produced = bool(names) and all(Path(target, f"{name}.py").is_file() for name in names)
    if not produced or detail is not None:
        if classify(produced, findings, detail) == "model_errors":
            return _verdict("model_errors", "NESTML reports errors in the model", findings), info
        reason = detail or "NESTML's Python target produced no code for this model"
        return _verdict("cannot_simulate", reason, findings), info
    return None, info


def _version() -> str:
    import pynestml

    return str(getattr(pynestml, "__version__", "?"))


def _reusable(cache: Path | None) -> dict | None:
    """The info of generated code that was kept for this model and this NESTML, or None."""
    if cache is None:
        return None
    try:
        info = json.loads((cache / INFO).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return info if info.get("nestml") == _version() and (cache / PACKAGE).is_dir() else None


def events(
    code: str,
    raw_options: object,
    parts: list[str] | None = None,
    cache: Path | None = None,
    resume: dict | None = None,
    panels: list[int] | None = None,
) -> Iterator[dict]:
    """The characterisation as events (see ``events.py``): ``stage`` events while the code is made, then the parts.

    *parts* are the parts to make (None: all). *cache* is a folder where the generated code is kept for this model: when
    it is there already, it is used (a run of one part need not wait for NESTML again), else it is put there."""
    options = parse_options(raw_options)
    names = MODEL_RE.findall(code)
    with tempfile.TemporaryDirectory() as work:
        info = _reusable(cache)
        if info is not None:
            root, findings, names = cache, info["findings"], info["names"]
        else:
            yield {"part": "stage", "data": "generating"}
            verdict, info = _generate(code, names, Path(work))
            if verdict is not None:
                yield verdict
                return
            root, findings = Path(work), info["findings"]
            if cache is not None:  # kept for the next run: put in place whole, so that nobody sees half of it
                _keep(Path(work), cache, {**info, "nestml": _version()})
                root = cache
        target = root / PACKAGE
        for name in names:
            source_text = (target / f"{name}.py").read_text(encoding="utf-8")
            if f"class Neuron_{name}" in source_text:
                break
        else:
            yield _verdict("cannot_simulate", "the model is not a neuron: only a neuron can be driven alone")
            return
        yield {"part": "stage", "data": "simulating"}
        sys.path.insert(0, str(root))
        try:
            module = importlib.import_module(f"{PACKAGE}.{name}")
            cls = getattr(module, f"Neuron_{name}")
            units = {a or c: b or d for a, b, c, d in TYPE_COMMENT.findall(source_text)}
            continuous = [(port, unit.strip()) for port, unit in CONTINUOUS_PORT.findall(code)]
            model = Model(
                make=lambda step: cls(step),
                name=name,
                units=units,
                continuous=continuous,
                build=lambda step, values: construct(cls, step, values),
            )
            yield {"part": "verdict", "data": {"verdict": "ok", "detail": None, "findings": findings}}
            yield from characterise_events(model, options, parts, resume, panels)
        except Exception as exc:  # noqa: BLE001 (whatever the generated code does wrong is an outcome, not a crash)
            # most often the Python target's generated code that does not run (it misses a function such as `ln`)
            yield _verdict("cannot_simulate", f"the generated code failed: {type(exc).__name__}: {exc}", findings)
        finally:
            sys.path.remove(str(root))


def _keep(work: Path, cache: Path, info: dict) -> None:
    """Put the generated package of *work* into *cache*, with its info, in one move."""
    cache.parent.mkdir(parents=True, exist_ok=True)
    staging = Path(tempfile.mkdtemp(dir=cache.parent, prefix=".part-"))
    try:
        shutil.copytree(work / PACKAGE, staging / PACKAGE)
        (staging / INFO).write_text(json.dumps(info), encoding="utf-8")
        shutil.rmtree(cache, ignore_errors=True)
        os.replace(staging, cache)
    except OSError:
        shutil.rmtree(staging, ignore_errors=True)  # not kept: the run goes on with the code in *work*


def characterisation(code: str, raw_options: object, parts: list[str] | None = None) -> dict:
    """The whole result at once: the events added up."""
    result = fresh()
    for event in events(code, raw_options, parts):
        merge(result, event)
    return result


def main() -> None:
    payload = json.loads(sys.stdin.read())
    real_stdout = sys.stdout
    sys.stdout = sys.stderr  # pynestml prints its log to stdout; keep stdout for the events only

    def emit(event: dict) -> None:
        real_stdout.write(json.dumps(event, separators=(",", ":")) + "\n")  # one event a line, at once
        real_stdout.flush()

    try:
        cache = payload.get("cache")
        parts = parse_parts(payload.get("parts"))
        resume = payload.get("resume") if isinstance(payload.get("resume"), dict) else None
        panels = payload.get("panels") if isinstance(payload.get("panels"), list) else None
        for event in events(
            payload["code"], payload.get("options"), parts, Path(cache) if cache else None, resume, panels
        ):
            emit(event)
    except ValueError as exc:  # bad options: the server checks them first, so this is only a second line of defence
        emit(_verdict("internal", str(exc)))
    except Exception as exc:  # noqa: BLE001 (a failure of the worker: the events so far are kept, this one says why)
        emit(_verdict("internal", f"{type(exc).__name__}: {exc}"))
    finally:
        sys.stdout = real_stdout
    os._exit(0)  # as the generation worker: skip the interpreter's teardown (numpy/scipy sometimes segfault in it)


if __name__ == "__main__":
    main()
