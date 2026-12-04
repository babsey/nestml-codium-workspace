"""One-shot worker for the code-generation check: ``{"code": ...}`` on stdin, ``{"generation": {...}}`` on stdout.

It asks NESTML to generate code for the model with the pure-Python target (the only target that needs neither NEST nor
a compiler) and classifies the outcome. The check exists because a model can parse and pass every semantic check yet
still produce no code: for example an ODE whose units do not match, or `spikes * 1 mV / (1 / s)`.

The report has ``files``: the Python code NESTML generated for each model of the text (``{"<name>.py": source}``),
empty when it produced none.

Verdicts (see ``classify``):

- ``generated``: code was produced.
- ``model_errors``: NESTML logged at least one error about the model (a position, a reason). These checks run before
  any target-specific code, so they apply to every code generator: reliable evidence that the model is wrong.
- ``inconclusive``: no code and no logged error, usually because the Python target itself crashed in its own
  templates. Measured on NESTML 9.0.1: all 10 official synapse models and 5 of 30 official neuron models end here
  although they are fine for NEST. That says nothing about the model, so it must not be reported as a failure.

Like the validator, it uses a fresh process per call because pynestml keeps global state.
"""

from __future__ import annotations

import json
import os
import re
import sys
import tempfile
from pathlib import Path

from nestml_codium.model.validate.worker import findings_from_log

TARGET = "python_standalone"
MODEL_RE = re.compile(r"^model\s+(\w+)\s*:", re.MULTILINE)


def classify(produced: bool, findings: list[dict], detail: str | None) -> str:
    """The verdict for one generation attempt (a pure function, so the rule is easy to test)."""
    if produced and detail is None:
        return "generated"
    if any(f["severity"] == "error" for f in findings):
        return "model_errors"
    return "inconclusive"


def generate(code: str) -> dict:
    from pynestml.frontend.pynestml_frontend import generate_python_standalone_target
    from pynestml.utils.logger import Logger

    names = MODEL_RE.findall(code)
    detail = None
    with tempfile.TemporaryDirectory() as work:
        source, target = Path(work, "in"), Path(work, "out")
        source.mkdir()
        (source / "model.nestml").write_text(code, encoding="utf-8")
        try:
            generate_python_standalone_target(input_path=str(source), target_path=str(target), logging_level="WARNING")
        except BaseException as exc:  # noqa: BLE001 (incl. SystemExit: any failure of the generator is an outcome)
            detail = f"{type(exc).__name__}: {exc}"
        produced = bool(names) and all(Path(target, f"{name}.py").is_file() for name in names)
        # the code of the model(s) itself, not the files every generated package shares (neuron.py, simulator.py, ...)
        files = {f"{n}.py": Path(target, f"{n}.py").read_text(encoding="utf-8") for n in names if produced}
    findings = findings_from_log(Logger.get_log())
    verdict = classify(produced, findings, detail)
    if verdict == "inconclusive" and detail is None:
        detail = "NESTML produced no code and logged no error"
    return {"target": TARGET, "verdict": verdict, "findings": findings, "detail": detail, "files": files}


def main() -> None:
    payload = json.loads(sys.stdin.read())
    real_stdout = sys.stdout
    sys.stdout = sys.stderr  # pynestml prints its log to stdout; keep stdout for the JSON result only
    try:
        result = generate(payload["code"])
    finally:
        sys.stdout = real_stdout
    real_stdout.write(json.dumps({"generation": result}))
    real_stdout.flush()
    # The result is out. Skip the interpreter's teardown: numpy/scipy sometimes segfault in garbage collection at exit
    # (about 1 run in 15), which would turn a finished check into a failed one.
    os._exit(0)


if __name__ == "__main__":
    main()
