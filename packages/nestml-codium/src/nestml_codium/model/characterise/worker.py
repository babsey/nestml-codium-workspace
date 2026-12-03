"""One-shot worker: ``{"code": ..., "options": {...}}`` on stdin, one event (see ``events.py``) a line on stdout.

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
import sys
import tempfile
from collections.abc import Iterator
from pathlib import Path

from nestml_codium.model.characterise.events import fresh, merge
from nestml_codium.model.characterise.experiments import Model
from nestml_codium.model.characterise.options import parse_options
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


def events(code: str, raw_options: object) -> Iterator[dict]:
    """The characterisation as events (see ``events.py``): ``stage`` events while the code is made, then the parts."""
    from pynestml.frontend.pynestml_frontend import generate_python_standalone_target
    from pynestml.utils.logger import Logger

    options = parse_options(raw_options)
    names = MODEL_RE.findall(code)
    yield {"part": "stage", "data": "generating"}
    with tempfile.TemporaryDirectory() as work:
        source, target = Path(work, "in"), Path(work, "characterise_out")  # the name of the generated package
        source.mkdir()
        (source / "model.nestml").write_text(code, encoding="utf-8")
        detail = None
        try:
            generate_python_standalone_target(input_path=str(source), target_path=str(target), logging_level="WARNING")
        except BaseException as exc:  # noqa: BLE001 (incl. SystemExit: any failure of the generator is an outcome)
            detail = f"{type(exc).__name__}: {exc}"
        findings = findings_from_log(Logger.get_log())
        produced = bool(names) and all(Path(target, f"{name}.py").is_file() for name in names)
        if not produced or detail is not None:
            if classify(produced, findings, detail) == "model_errors":
                yield _verdict("model_errors", "NESTML reports errors in the model", findings)
                return
            reason = detail or "NESTML's Python target produced no code for this model"
            yield _verdict("cannot_simulate", reason, findings)
            return
        for name in names:
            source_text = Path(target, f"{name}.py").read_text(encoding="utf-8")
            if f"class Neuron_{name}" in source_text:
                break
        else:
            yield _verdict("cannot_simulate", "the model is not a neuron: only a neuron can be driven alone")
            return
        yield {"part": "stage", "data": "simulating"}
        sys.path.insert(0, work)
        try:
            module = importlib.import_module(f"characterise_out.{name}")
            cls = getattr(module, f"Neuron_{name}")
            units = {a or c: b or d for a, b, c, d in TYPE_COMMENT.findall(source_text)}
            continuous = [(port, unit.strip()) for port, unit in CONTINUOUS_PORT.findall(code)]
            model = Model(make=lambda step: cls(step), name=name, units=units, continuous=continuous)
            yield {"part": "verdict", "data": {"verdict": "ok", "detail": None, "findings": findings}}
            yield from characterise_events(model, options)
        except Exception as exc:  # noqa: BLE001 (whatever the generated code does wrong is an outcome, not a crash)
            # most often the Python target's generated code that does not run (it misses a function such as `ln`)
            yield _verdict("cannot_simulate", f"the generated code failed: {type(exc).__name__}: {exc}", findings)
        finally:
            sys.path.remove(work)


def characterisation(code: str, raw_options: object) -> dict:
    """The whole result at once: the events added up."""
    result = fresh()
    for event in events(code, raw_options):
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
        for event in events(payload["code"], payload.get("options")):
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
