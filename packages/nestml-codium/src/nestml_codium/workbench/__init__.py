"""The local web workbench: the browser editor and the service behind it.

``core.py`` (``WorkbenchCore``) is the one place where logic lives; ``api.py`` is the thin Starlette layer over it
(loopback only, token, Host/Origin checks); ``static_files.py`` and ``static/`` (the committed UI build, made from
``ui/``) are the editor page; ``environment.py`` reports what is installed; ``launcher.py`` starts the workbench
inside the MCP server's process.
"""
