"""Starlette HTTP API for the browser workbench. Loopback only; every request is guarded."""

from __future__ import annotations

import contextlib
import hmac
import json
from collections.abc import Awaitable, Callable
from pathlib import Path

from starlette.applications import Starlette
from starlette.concurrency import run_in_threadpool
from starlette.requests import Request
from starlette.responses import JSONResponse, Response, StreamingResponse
from starlette.routing import Mount, Route

from nestml_codium.core.workspace import ConflictError, text_hash
from nestml_codium.workbench.core import WorkbenchCore
from nestml_codium.workbench.static_files import RevalidatingStaticFiles

STATIC_DIR = Path(__file__).parent / "static"
Handler = Callable[[Request], Awaitable[Response]]


def _error(status: int, kind: str, message: str, **extra) -> JSONResponse:
    return JSONResponse({"ok": False, "kind": kind, "message": message, **extra}, status_code=status)


def _ok(data) -> JSONResponse:
    return JSONResponse({"ok": True, "data": data})


def _opt_int(value) -> int | None:
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError("version must be an integer")
    return value


class RunResponse(StreamingResponse):
    """A streamed run that is stopped when the response ends, however it ends.

    When the client goes away the server fails to send the next chunk and stops asking the generator for more, which
    is then left suspended, holding the run: the worker would carry on and the next run would wait for it. So the end
    of the response cancels the run and closes the stream, which frees it."""

    def __init__(self, run, content, **kwargs) -> None:
        super().__init__(content, **kwargs)
        self._run = run

    async def __call__(self, scope, receive, send) -> None:
        try:
            await super().__call__(scope, receive, send)
        finally:
            await run_in_threadpool(self._run.close)  # kills the worker and lets the next run start


def create_app(core: WorkbenchCore, token: str, port: int) -> Starlette:
    allowed_hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
    allowed_origins = {f"http://{h}" for h in allowed_hosts}

    def guarded(fn: Handler) -> Handler:
        async def wrapper(request: Request) -> Response:
            if request.headers.get("host") not in allowed_hosts:
                return _error(403, "forbidden", "bad host")
            origin = request.headers.get("origin")
            if origin is not None and origin not in allowed_origins:
                return _error(403, "forbidden", "bad origin")
            supplied = request.headers.get("authorization", "").removeprefix("Bearer ")
            supplied = supplied or request.query_params.get("t", "")
            if not hmac.compare_digest(supplied, token):
                return _error(401, "unauthorized", "missing or wrong token")
            try:
                return await fn(request)
            except ConflictError as exc:
                return _error(409, "conflict", str(exc), diff=exc.diff)
            except ValueError as exc:
                return _error(400, "invalid", str(exc))

        return wrapper

    async def body(request: Request) -> dict:
        try:
            data = await request.json()
        except ValueError as exc:
            raise ValueError("body must be JSON") from exc
        if not isinstance(data, dict):
            raise ValueError("body must be a JSON object")
        return data

    async def models(request: Request) -> Response:
        return _ok(core.models())

    async def model(request: Request) -> Response:
        version = request.query_params.get("version")
        return _ok(core.model(request.path_params["id"], int(version) if version else None))

    async def history(request: Request) -> Response:
        return _ok(core.versions(request.path_params["id"], diff=request.query_params.get("diff") == "1"))

    async def check(request: Request) -> Response:
        data = await body(request)
        # a check takes ~0.5 s of blocking work: run it in a thread so the server keeps answering meanwhile
        findings = await run_in_threadpool(core.check, data.get("code", ""))
        return _ok([f.to_dict() for f in findings])

    async def save(request: Request) -> Response:
        data = await body(request)
        overwrite, base_hash = data.get("overwrite", False), data.get("base_hash")
        if not isinstance(overwrite, bool):
            raise ValueError("overwrite must be true or false")
        if base_hash is not None and not isinstance(base_hash, str):
            raise ValueError("base_hash must be a string")
        saved = core.save(
            data.get("id", ""), data.get("code", ""), _opt_int(data.get("base_version")), overwrite, base_hash
        )
        # the model list shows whether this version passed the check; the save has succeeded either way, so a
        # validator that is down only leaves the version a draft
        with contextlib.suppress(Exception):
            await run_in_threadpool(core.validate, saved["id"], saved["version"])
        return _ok({**saved, "hash": text_hash(data.get("code", ""))})  # what an overwriting Save is based on next

    async def delete(request: Request) -> Response:
        data = await body(request)
        return _ok(core.delete(data.get("id", ""), _opt_int(data.get("version"))))

    async def generation(request: Request) -> Response:
        data = await body(request)
        # seconds of work in another process: wait for it in a thread so the server keeps answering
        return _ok(await run_in_threadpool(core.check_generation, data.get("code", "")))

    async def python(request: Request) -> Response:
        data = await body(request)
        # the same seconds of work as the generation check: in a thread so the server keeps answering
        return _ok(await run_in_threadpool(core.generated_python, data.get("code", "")))

    async def characterisation(request: Request) -> Response:
        data = await body(request)
        # up to a minute or two of work in another process: wait for it in a thread so the server keeps answering
        return _ok(await run_in_threadpool(core.characterisation, data.get("code", ""), data.get("options")))

    async def characterisation_stream(request: Request) -> Response:
        data = await body(request)
        # the text and the settings are checked before the stream starts, so a bad one is a 400 and not half a stream
        stream = core.characterisation_stream(data.get("code", ""), data.get("options"), data.get("parts"))
        done = object()

        async def lines():  # one event a line; each wait for the next event is in a thread, the server keeps answering
            try:
                while True:
                    event = await run_in_threadpool(next, stream, done)
                    if event is done:
                        return
                    yield json.dumps({"ok": True, "data": event}, separators=(",", ":")) + "\n"
            finally:
                stream.cancel()  # the listener is gone (or the run is over): stop the worker, whatever it is doing

        return RunResponse(stream, lines(), media_type="application/x-ndjson", headers={"Cache-Control": "no-store"})

    async def characterisation_stored(request: Request) -> Response:
        data = await body(request)
        return _ok(
            core.characterisation_stored(data.get("code", ""), data.get("options"), data.get("parts"))
        )  # a file read

    async def environment(request: Request) -> Response:
        return _ok(core.environment()["nestml"])  # only the NESTML part: the editor needs no paths

    async def setup(request: Request) -> Response:
        # the engine may be another Python that has to be asked: in a thread so the server keeps answering
        return _ok(await run_in_threadpool(core.setup_report))

    async def setup_settings(request: Request) -> Response:
        return _ok(core.save_settings(await body(request)))

    async def setup_fetch_start(request: Request) -> Response:
        return _ok(core.start_fetch((await body(request)).get("what")))

    async def setup_fetch_status(request: Request) -> Response:
        return _ok(core.fetch_status(request.path_params["what"]))

    async def presets(request: Request) -> Response:
        return _ok(core.list_presets(request.path_params["id"]))

    async def preset_save(request: Request) -> Response:
        data = await body(request)
        overwrite = data.get("overwrite") is True
        return _ok(core.save_preset(data.get("id", ""), data.get("name"), data.get("values"), overwrite))

    async def preset_delete(request: Request) -> Response:
        data = await body(request)
        return _ok(core.delete_preset(data.get("id", ""), data.get("name")))

    async def library(request: Request) -> Response:
        return _ok(core.library(request.query_params.get("kind")))

    async def library_model(request: Request) -> Response:
        return _ok(core.library_model(request.path_params["kind"], request.path_params["name"]))

    async def unknown_route(request: Request) -> Response:
        return _error(
            404,
            "not_found",
            f"no such API route: {request.url.path}. If NESTML Codium was just updated, restart the server.",
        )

    async def completions(request: Request) -> Response:
        wanted = request.query_params.get("types")  # "unit,type": only these kinds (the editor asks by context)
        return _ok(core.completions(request.query_params.get("prefix", ""), wanted.split(",") if wanted else None))

    async def vocabulary(request: Request) -> Response:
        return _ok(core.vocabulary())

    async def hover(request: Request) -> Response:
        return _ok(core.hover(request.query_params.get("word", "")))

    async def state(request: Request) -> Response:
        if request.method == "POST":
            core.set_ui_state(await body(request))
        return _ok(core.ui_state)

    routes = [
        Route("/api/models", guarded(models)),
        Route("/api/models/{id}", guarded(model)),
        Route("/api/history/{id}", guarded(history)),
        Route("/api/presets/save", guarded(preset_save), methods=["POST"]),
        Route("/api/presets/delete", guarded(preset_delete), methods=["POST"]),
        Route("/api/presets/{id}", guarded(presets)),
        Route("/api/library", guarded(library)),
        Route("/api/library/{kind}/{name}", guarded(library_model)),
        Route("/api/check", guarded(check), methods=["POST"]),
        Route("/api/generation", guarded(generation), methods=["POST"]),
        Route("/api/python", guarded(python), methods=["POST"]),
        Route("/api/characterisation", guarded(characterisation), methods=["POST"]),
        Route("/api/characterisation/stream", guarded(characterisation_stream), methods=["POST"]),
        Route("/api/characterisation/stored", guarded(characterisation_stored), methods=["POST"]),
        Route("/api/environment", guarded(environment)),
        Route("/api/setup", guarded(setup)),
        Route("/api/setup/settings", guarded(setup_settings), methods=["POST"]),
        Route("/api/setup/fetch", guarded(setup_fetch_start), methods=["POST"]),
        Route("/api/setup/fetch/{what}", guarded(setup_fetch_status)),
        Route("/api/save", guarded(save), methods=["POST"]),
        Route("/api/delete", guarded(delete), methods=["POST"]),
        Route("/api/completions", guarded(completions)),
        Route("/api/hover", guarded(hover)),
        Route("/api/vocabulary", guarded(vocabulary)),
        Route("/api/state", guarded(state), methods=["GET", "POST"]),
        Route("/api/{rest:path}", guarded(unknown_route), methods=["GET", "POST"]),  # JSON 404, not the static one
    ]
    if STATIC_DIR.is_dir():
        routes.append(Mount("/", RevalidatingStaticFiles(directory=STATIC_DIR, html=True)))
    return Starlette(routes=routes)
