"""Subprocess worker: reads ``{"code": ...}`` as JSON on stdin, prints ``{"findings": [...]}`` on stdout.

pynestml keeps global state (Logger, symbol tables), so every check runs in a fresh process.
"""

from __future__ import annotations

import json
import os
import sys
import tempfile

LEVELS = {"WARNING": "warning", "ERROR": "error"}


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
    out, seen = [], set()
    for _artifact, _node, level, msg_code, loc, text in Logger.get_messages():
        sev = LEVELS.get(level.name)
        if sev is None:
            continue
        line, col = _location(loc)
        key = (sev, text, line, col)
        if key in seen:
            continue
        seen.add(key)
        name = getattr(msg_code, "name", None) or "NML_SYNTAX"
        out.append({"severity": sev, "code": name, "message": text, "line": line, "column": col})
    return out


def main() -> None:
    payload = json.loads(sys.stdin.read())
    real_stdout = sys.stdout
    sys.stdout = sys.stderr  # pynestml prints its log to stdout; keep stdout for the JSON result only
    try:
        findings = run(payload["code"])
    finally:
        sys.stdout = real_stdout
    real_stdout.write(json.dumps({"findings": findings}))


if __name__ == "__main__":
    main()
