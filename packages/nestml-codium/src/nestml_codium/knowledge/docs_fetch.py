"""Fetch the NESTML model docs from GitHub and store them locally as Markdown.

Source: ``doc/models_library/<name>.rst`` of ``nest/nestml`` at the given ref. Layout written:
``<dest>/models/<name>.md``, each with a source banner. Reuses the hosts, limits and checks of ``fetch.py``.
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import quote

from nestml_codium.knowledge.models_fetch import (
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
from nestml_codium.knowledge.rst import rst_to_md

DOCS_PREFIX = "doc/models_library/"
# where the language reference is, newest layout first: one file up to NESTML 9.0.1 (`doc/nestml_language.rst`), and
# in 9.0.0 the concepts page of a folder of pages (the same text, so the same headings)
LANGUAGE_PATHS = ("doc/nestml_language.rst", "doc/nestml_language/nestml_language_concepts.rst")
REFERENCE_NAMES = ("language", "functions")  # <docs>/language.md, <docs>/functions.md
FUNCTIONS_HEADING = "Functions"  # the section of the language reference that holds the predefined functions
MAX_DOCS = 500


@dataclass
class DocsReport:
    ref: str
    dest: Path
    saved: list[str] = field(default_factory=list)
    skipped: list[str] = field(default_factory=list)
    failed: dict[str, str] = field(default_factory=dict)
    reference: list[str] = field(default_factory=list)  # "language", "functions"


def extract_section(markdown: str, title: str) -> str | None:
    """The part of ``markdown`` from the heading ``title`` to the next heading of the same or a higher level."""
    lines, start, level, in_fence = markdown.splitlines(), None, 0, False
    for i, line in enumerate(lines):
        if line.startswith("```"):
            in_fence = not in_fence
        m = None if in_fence else re.match(r"^(#+) +(.*?)\s*$", line)
        if not m:
            continue
        if start is None and m.group(2) == title:
            start, level = i, len(m.group(1))
        elif start is not None and len(m.group(1)) <= level:
            return "\n".join(lines[start:i]).rstrip() + "\n"
    return None if start is None else "\n".join(lines[start:]).rstrip() + "\n"


def default_docs_dir() -> Path:
    env = os.environ.get("NESTML_DOCS_DIR")
    return Path(env).expanduser() if env else default_library_dir().parent / "docs"


def fetch_docs(dest: Path | None = None, ref: str | None = None, get: Getter = http_get) -> DocsReport:
    """Download and convert the model docs into ``<dest>/models/``. One failing file does not stop the rest."""
    ref = _check_ref(default_ref() if ref is None else ref)
    dest = Path(dest) if dest else default_docs_dir()
    remote = list_remote_tree(ref, get)
    paths = [p for p in remote if p.startswith(DOCS_PREFIX) and p.endswith(".rst")]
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
    language_path = next((p for p in LANGUAGE_PATHS if p in remote), None)
    if language_path is None:  # said out loud: a silent skip hid the 9.0.0 layout
        report.failed["language"] = f"no language reference in the repository (looked for {', '.join(LANGUAGE_PATHS)})"
    else:
        _fetch_reference(dest, ref, get, report, language_path)
    return report


def _fetch_reference(dest: Path, ref: str, get: Getter, report: DocsReport, language_path: str) -> None:
    """The language reference as ``language.md`` and its section on functions as ``functions.md``."""
    ref_q = quote(ref, safe="")
    try:
        rst = get(f"https://{RAW_HOST}/{REPO}/{ref_q}/{language_path}", MAX_FILE_BYTES).decode("utf-8", "replace")
        banner = f"> Source: https://github.com/{REPO}/blob/{ref_q}/{language_path} · {REPO} {ref}\n\n"
        body = rst_to_md(rst)
        _write_atomic(dest / "language.md", (banner + body).encode("utf-8"))
        report.reference.append("language")
        section = extract_section(body, FUNCTIONS_HEADING)
        if section is None:
            report.failed["functions"] = f"no '{FUNCTIONS_HEADING}' section in {language_path}"
            return
        _write_atomic(dest / "functions.md", (banner + section).encode("utf-8"))
        report.reference.append("functions")
    except (FetchError, OSError) as exc:
        report.failed["language"] = str(exc)


def list_docs(dest: Path | None = None) -> list[dict]:
    dest = Path(dest) if dest else default_docs_dir()
    return [
        {"name": f.stem, "size": f.stat().st_size} for f in sorted(dest.glob("models/*.md")) if SEGMENT_RE.match(f.stem)
    ]


def read_doc(name: str, dest: Path | None = None) -> str:
    if not (isinstance(name, str) and SEGMENT_RE.match(name)):
        raise ValueError("name must be a plain name such as 'iaf_psc_delta_neuron'")
    path = (Path(dest) if dest else default_docs_dir()) / "models" / f"{name}.md"
    if not path.is_file():
        raise ValueError(f"no doc for {name}; run fetch_model_docs first")
    return path.read_text(encoding="utf-8")


def read_reference(name: str, dest: Path | None = None) -> str:
    """``language`` (the whole language reference) or ``functions`` (its section on functions)."""
    if name not in REFERENCE_NAMES:
        raise ValueError(f"name must be one of {', '.join(REFERENCE_NAMES)}")
    path = (Path(dest) if dest else default_docs_dir()) / f"{name}.md"
    if not path.is_file():
        raise ValueError(f"no {name} doc; run fetch_model_docs first")
    return path.read_text(encoding="utf-8")
