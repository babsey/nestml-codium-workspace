"""Findings: the diagnostics shape shared by the validator, the HTTP API and the MCP server."""

from __future__ import annotations

from dataclasses import asdict, dataclass

SEVERITIES = ("error", "warning", "info")


@dataclass(frozen=True)
class Finding:
    severity: str
    code: str
    message: str
    line: int | None = None
    column: int | None = None
    suggestion: str | None = None

    def to_dict(self) -> dict:
        return {k: v for k, v in asdict(self).items() if v is not None}


def has_errors(findings: list[Finding]) -> bool:
    return any(f.severity == "error" for f in findings)
