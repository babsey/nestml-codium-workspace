"""Error guards. SDK v2 shows a client only the message of ``ToolError``; other exceptions are masked.

These decorators turn the failures we expect (bad ids, unknown models, stale base versions) into errors
the model can read and act on.
"""

from __future__ import annotations

import functools
from collections.abc import Callable

from mcp.server.mcpserver.exceptions import ResourceNotFoundError, ToolError
from nestml_codium.core.workspace import ConflictError


def tool_guard(fn: Callable) -> Callable:
    @functools.wraps(fn)
    def wrapper(*args, **kwargs):
        try:
            return fn(*args, **kwargs)
        except ConflictError as exc:
            raise ToolError(f"{exc}\n\nDiff against the latest version:\n{exc.diff}") from exc
        except ValueError as exc:
            raise ToolError(str(exc)) from exc

    return wrapper


def resource_guard(fn: Callable) -> Callable:
    @functools.wraps(fn)
    def wrapper(*args, **kwargs):
        try:
            return fn(*args, **kwargs)
        except ValueError as exc:
            raise ResourceNotFoundError(str(exc)) from exc

    return wrapper
