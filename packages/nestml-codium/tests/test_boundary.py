import re
from pathlib import Path

SRC = Path(__file__).parents[1] / "src" / "nestml_codium"
IMPORT_MCP = re.compile(r"^\s*(?:from|import)\s+(?:mcp|nestml_mcp_server)\b", re.M)


def test_engine_never_imports_mcp():
    offenders = [str(p) for p in SRC.rglob("*.py") if IMPORT_MCP.search(p.read_text())]
    assert offenders == []


def test_source_files_stay_under_400_lines():
    too_long = [str(p) for p in SRC.rglob("*.py") if len(p.read_text().splitlines()) > 400]
    assert too_long == []
