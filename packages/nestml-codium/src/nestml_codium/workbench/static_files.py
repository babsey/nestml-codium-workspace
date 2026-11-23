"""The editor's static files, served so that a rebuilt bundle is never hidden behind a stale browser copy."""

from __future__ import annotations

from starlette.responses import Response
from starlette.staticfiles import StaticFiles
from starlette.types import Scope


class RevalidatingStaticFiles(StaticFiles):
    """``StaticFiles`` with ``Cache-Control: no-cache`` on every answer.

    Without any cache header a browser may reuse ``app.js`` for a while by its own guess (a fraction of the time since
    ``Last-Modified``), so after a rebuild a tab kept running the old code until a hard reload. ``no-cache`` does not
    forbid storing the file: the browser asks each time, and the ``ETag`` Starlette sets turns an unchanged file into a
    small ``304 Not Modified``.
    """

    async def get_response(self, path: str, scope: Scope) -> Response:
        response = await super().get_response(path, scope)
        response.headers["Cache-Control"] = "no-cache"
        return response
