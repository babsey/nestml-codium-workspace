"""Fetch the NESTML model docs from GitHub and store them locally as Markdown.

Source: ``doc/models_library/<name>.rst`` of ``nest/nestml`` at the given ref. Layout written:
``<dest>/models/<name>.md``, each with a source banner. Reuses the hosts, limits and checks of ``fetch.py``.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import quote

from nestml_codium.library.fetch import (
    MAX_FILE_BYTES,
    RAW_HOST,
    REPO,
    SEGMENT_RE,
    FetchError,
    Getter,
    _check_ref,
    _write_atomic,
    default_library_dir,
    default_ref,
    http_get,
    list_remote_tree,
)
from nestml_codium.library.rst import rst_to_md

DOCS_PREFIX = "doc/models_library/"
MAX_DOCS = 500


@dataclass
class DocsReport:
    ref: str
    dest: Path
    saved: list[str] = field(default_factory=list)
    skipped: list[str] = field(default_factory=list)
    failed: dict[str, str] = field(default_factory=dict)


def default_docs_dir() -> Path:
    env = os.environ.get("NESTML_DOCS_DIR")
    return Path(env).expanduser() if env else default_library_dir().parent / "docs"


def fetch_docs(dest: Path | None = None, ref: str | None = None, get: Getter = http_get) -> DocsReport:
    """Download and convert the model docs into ``<dest>/models/``. One failing file does not stop the rest."""
    ref = _check_ref(default_ref() if ref is None else ref)
    dest = Path(dest) if dest else default_docs_dir()
    paths = [p for p in list_remote_tree(ref, get) if p.startswith(DOCS_PREFIX) and p.endswith(".rst")]
    if len(paths) > MAX_DOCS:
        raise FetchError(f"refusing to download {len(paths)} docs (limit {MAX_DOCS})")
    report = DocsReport(ref=ref, dest=dest)
    for path in paths:
        name = path.removeprefix(DOCS_PREFIX).removesuffix(".rst")
        if not SEGMENT_RE.match(name):
            report.skipped.append(path)
            continue
        url = f"https://{RAW_HOST}/{REPO}/{quote(ref, safe='')}/{quote(path)}"
        try:
            rst = get(url, MAX_FILE_BYTES).decode("utf-8", errors="replace")
            banner = f"> Source: https://github.com/{REPO}/blob/{quote(ref, safe='')}/{path} · {REPO} {ref}\n\n"
            _write_atomic(dest / "models" / f"{name}.md", (banner + rst_to_md(rst)).encode("utf-8"))
        except (FetchError, OSError) as exc:
            report.failed[name] = str(exc)
            continue
        report.saved.append(name)
    return report
