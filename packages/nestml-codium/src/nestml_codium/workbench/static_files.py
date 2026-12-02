"""The editor's static files, served so that a rebuilt bundle is never hidden behind a stale browser copy."""

from __future__ import annotations

from starlette.exceptions import HTTPException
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
        try:
            response = await super().get_response(path, scope)
        except HTTPException as error:
            if error.status_code != 404 or not _is_page_route(path):
                raise
            response = await super().get_response("index.html", scope)
        response.headers["Cache-Control"] = "no-cache"
        return response


def _is_page_route(path: str) -> bool:
    """``net/`` and ``net/2/`` are routes of the page (a model and a version), served as the page itself.

    Anything that looks like a file (a dot in its last segment) stays a 404, so a missing script is not
    answered with HTML.
    """
    parts = [part for part in path.split("/") if part]
    return 1 <= len(parts) <= 2 and "." not in parts[-1]
