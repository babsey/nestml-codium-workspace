"""Subprocess worker: reads ``{"code": ...}`` as JSON on stdin, prints ``{"findings": [...]}`` on stdout.

pynestml keeps global state (Logger, symbol tables), so every check runs in a fresh process.
"""

from __future__ import annotations

import json
import os
import re
import sys
import tempfile

LEVELS = {"WARNING": "warning", "ERROR": "error"}
FACTOR_RE = re.compile(r"magnitude conversion from .+ to .+ with factor\s+([-+0-9.eE]+)")
UNIT_FACTOR_CODE = "IMPLICIT_UNIT_FACTOR"


def unit_factor(text: str) -> float | None:
    """The scale factor of an "Implicit magnitude conversion ... with factor F" message, else ``None``.

    NESTML only logs these at info level, yet the factor silently changes numbers (a spike weight multiplied by
    0.001, a time constant by 1000). Plain "Implicit casting from compatible type" messages are common and harmless.
    """
    match = FACTOR_RE.search(text)
    if match is None:
        return None
    try:
        return float(match.group(1))
    except ValueError:
        return None


def _location(loc) -> tuple[int | None, int | None]:
    if loc is None or loc.is_predefined_source_position() or loc.is_added_source_position():
        return None, None
    return loc.get_start_line(), loc.get_start_column()


def run(code: str) -> list[dict]:
    from pynestml.frontend.pynestml_frontend import init_predefined
    from pynestml.symbol_table.symbol_table import SymbolTable
    from pynestml.utils.ast_source_location import ASTSourceLocation
    from pynestml.utils.logger import Logger, LoggingLevel
    from pynestml.utils.model_parser import ModelParser

    SymbolTable.initialize_symbol_table(ASTSourceLocation(0, 0, 0, 0))
    init_predefined()
    Logger.init_logger(LoggingLevel.INFO)
    fd, path = tempfile.mkstemp(suffix=".nestml")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(code)
        try:
            ModelParser.parse_file(path)
        except RecursionError:
            return [{"severity": "error", "code": "NML_INTERNAL", "message": "validator recursion limit"}]
    finally:
        os.unlink(path)
    return findings_from_log(Logger.get_log())


def findings_from_log(log) -> list[dict]:
    """Turn pynestml's log into findings.

    ``log`` is ``Logger.get_log()``: a map id -> ``(artifact, node, level, code, position, message)``. That call
    behaves the same in NESTML 8.2 through 9.x, unlike ``Logger.get_messages()``, which returns this same map in
    8.2 (so unpacking its items failed there) but a list of tuples from 8.3 on.
    """
    out, seen = [], set()
    for _artifact, _node, level, msg_code, loc, text in log.values():
        sev = LEVELS.get(level.name)
        name = getattr(msg_code, "name", None) or "NML_SYNTAX"
        if sev is None:
            factor = unit_factor(text)  # an info message, but one that changes numbers: promote it
            if factor is None or abs(factor - 1.0) < 1e-9:
                continue
            sev, name = "warning", UNIT_FACTOR_CODE
            text = f"{text.strip()}. A silent scale factor: check the units of this expression."
        line, col = _location(loc)
        key = (sev, text, line, col)
        if key in seen:
            continue
        seen.add(key)
        out.append({"severity": sev, "code": name, "message": text, "line": line, "column": col})
    return out


WARM_UP_CODE = "model warm_up:\n    state:\n        x integer = 0\n"


def serve() -> None:
    """Long-lived mode: one JSON request per stdin line, one JSON reply per stdout line, until stdin closes.

    Imports pynestml once (the expensive part), then every request re-initialises the global symbol tables
    and the Logger in ``run``, so results do not depend on earlier requests.
    """
    protocol = sys.stdout
    sys.stdout = sys.stderr  # pynestml prints its log to stdout; the protocol gets the real stdout only
    run(WARM_UP_CODE)  # pays the import cost now, before the first real request
    protocol.write(json.dumps({"ready": True}) + "\n")
    protocol.flush()
    for line in sys.stdin:
        try:
            reply = {"findings": run(json.loads(line)["code"])}
        except Exception as exc:  # noqa: BLE001 (any pynestml failure becomes an error reply; caller restarts us)
            reply = {"error": f"{type(exc).__name__}: {exc}"}
        protocol.write(json.dumps(reply) + "\n")
        protocol.flush()


def main() -> None:
    if "--serve" in sys.argv[1:]:
        serve()
        return
    payload = json.loads(sys.stdin.read())
    real_stdout = sys.stdout
    sys.stdout = sys.stderr  # pynestml prints its log to stdout; keep stdout for the JSON result only
    try:
        findings = run(payload["code"])
    finally:
        sys.stdout = real_stdout
    real_stdout.write(json.dumps({"findings": findings}))
    real_stdout.flush()
    # The result is out. Skip the interpreter's teardown: numpy/scipy sometimes segfault in garbage collection at exit
    # (about 1 run in 15), which would turn a finished check into a failed one.
    os._exit(0)


if __name__ == "__main__":
    main()
