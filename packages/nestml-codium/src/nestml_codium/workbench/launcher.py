"""Lazily start the browser workbench on loopback inside the current process (used by the MCP server)."""

from __future__ import annotations

import secrets
import socket
import threading
from urllib.parse import quote

import uvicorn

from nestml_codium.workbench.api import create_app
from nestml_codium.workbench.core import WorkbenchCore


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class WorkbenchLauncher:
    def __init__(self, core: WorkbenchCore, port: int | None = None) -> None:
        self._core = core
        self._port = port
        self._token = secrets.token_urlsafe(24)
        self._server: uvicorn.Server | None = None
        self._lock = threading.Lock()

    @property
    def running(self) -> bool:
        return self._server is not None

    def _ensure_started(self) -> int:
        with self._lock:
            if self._server is None:
                self._port = self._port or _free_port()
                config = uvicorn.Config(
                    create_app(self._core, self._token, self._port),
                    host="127.0.0.1",
                    port=self._port,
                    log_level="warning",
                )
                self._server = uvicorn.Server(config)
                self._server.install_signal_handlers = lambda: None  # not in the main thread
                threading.Thread(target=self._server.run, name="nestml-workbench", daemon=True).start()
            return self._port or 0

    def link(self, model_id: str | None = None, version: int | None = None) -> str:
        port = self._ensure_started()
        path = "/"
        if model_id:  # the page's route: /<model>/ for the latest version, /<model>/<version>/ for one
            path = f"/{quote(model_id, safe='')}/" + (f"{int(version)}/" if version is not None else "")
        url = f"http://127.0.0.1:{port}{path}?t={self._token}"
        return url

    def stop(self) -> None:
        with self._lock:
            if self._server is not None:
                self._server.should_exit = True
                self._server = None
