"""Fetch the NESTML model library from GitHub into a local shared folder.

Layout written: ``<dest>/<kind>/<name>.nestml`` (kind is ``neurons`` or ``synapses``) and nothing else: the
library folder holds only ``.nestml`` files. Only public data is requested, from two fixed hosts, using the
standard library.
"""

from __future__ import annotations

import importlib.metadata
import json
import os
import re
import tempfile
import urllib.error
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import quote, urlparse

REPO = "nest/nestml"
API_HOST = "api.github.com"
RAW_HOST = "raw.githubusercontent.com"
ALLOWED_HOSTS = {API_HOST, RAW_HOST}
USER_AGENT = "nestml-codium"  # generic on purpose: no user or project details are sent
REF_RE = re.compile(r"^[A-Za-z0-9._-]{1,100}$")
SEGMENT_RE = re.compile(r"^[A-Za-z0-9_]{1,100}$")
MAX_FILE_BYTES = 1_000_000
MAX_TREE_BYTES = 20_000_000
MAX_MODELS = 500

Getter = Callable[[str, int], bytes]  # (url, max_bytes) -> body


class FetchError(ValueError):
    """The fetch could not run (bad argument, network failure, unexpected response)."""


@dataclass
class FetchReport:
    ref: str
    dest: Path
    saved: list[str] = field(default_factory=list)  # "<kind>/<name>"
    skipped: list[str] = field(default_factory=list)  # remote paths ignored (odd names, wrong place)
    failed: dict[str, str] = field(default_factory=dict)  # "<kind>/<name>" -> reason

    def to_dict(self) -> dict:
        return {
            "ref": self.ref,
            "dest": str(self.dest),
            "saved": self.saved,
            "skipped": self.skipped,
            "failed": self.failed,
        }


def default_library_dir() -> Path:
    env = os.environ.get("NESTML_LIBRARY_DIR")
    if env:
        return Path(env).expanduser()
    return Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local" / "share")) / "nestml-codium" / "library"


def default_ref() -> str:
    """The release tag matching the installed NESTML, so models fit the parser we validate with."""
    try:
        return f"v{importlib.metadata.version('NESTML')}"
    except importlib.metadata.PackageNotFoundError:
        return "master"


def http_get(url: str, max_bytes: int) -> bytes:
    host = urlparse(url)
    if host.scheme != "https" or host.hostname not in ALLOWED_HOSTS:
        raise FetchError(f"refusing to fetch {url!r}: only https://{API_HOST} and https://{RAW_HOST} are allowed")
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "*/*"})
    try:
        with urllib.request.urlopen(request, timeout=30) as response:  # noqa: S310 (scheme and host checked above)
            body = response.read(max_bytes + 1)
    except urllib.error.HTTPError as exc:
        raise FetchError(f"GitHub answered {exc.code} for {url}") from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise FetchError(f"network error for {url}: {exc}") from exc
    if len(body) > max_bytes:
        raise FetchError(f"response from {url} is larger than {max_bytes} bytes")
    return body


def _check_ref(ref: str) -> str:
    if not isinstance(ref, str) or not REF_RE.match(ref) or ref.startswith(".") or ".." in ref:
        raise FetchError("ref must be a tag or branch name made of letters, digits, '.', '_' and '-'")
    return ref


def _check_kinds(kinds: list[str] | None) -> set[str] | None:
    if kinds is None:
        return None
    if not isinstance(kinds, list) or not all(isinstance(k, str) and SEGMENT_RE.match(k) for k in kinds):
        raise FetchError("kinds must be a list of names such as ['neurons', 'synapses']")
    return set(kinds)


def _remote_blobs(ref: str, get: Getter) -> list[str]:
    url = f"https://{API_HOST}/repos/{REPO}/git/trees/{quote(ref, safe='')}?recursive=1"
    try:
        tree = json.loads(get(url, MAX_TREE_BYTES))
        entries = tree["tree"]
        truncated = bool(tree.get("truncated"))
        paths = [e["path"] for e in entries if isinstance(e, dict) and e.get("type") == "blob"]
    except (ValueError, KeyError, TypeError) as exc:
        raise FetchError("unexpected answer from the GitHub trees API") from exc
    if truncated:
        raise FetchError("the repository listing is too large (GitHub truncated it); try a different ref")
    return paths


def list_remote_tree(ref: str, get: Getter = http_get) -> list[str]:
    """Return every file path of ``nest/nestml`` at ``ref`` (sorted)."""
    return sorted(_remote_blobs(ref, get))


def list_remote_models(ref: str, get: Getter = http_get) -> tuple[list[tuple[str, str, str]], list[str]]:
    """Return ``([(remote_path, kind, name), ...], skipped_paths)`` for ``models/<kind>/<name>.nestml``."""
    found, skipped = [], []
    for path in _remote_blobs(ref, get):
        if not path.startswith("models/") or not path.endswith(".nestml"):
            continue
        parts = path.split("/")
        name = parts[-1].removesuffix(".nestml")
        if len(parts) != 3 or not SEGMENT_RE.match(parts[1]) or not SEGMENT_RE.match(name):
            skipped.append(path)
            continue
        found.append((path, parts[1], name))
    return sorted(found, key=lambda t: t[0]), skipped


def _write_atomic(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".part-")
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(data)
        os.replace(tmp, path)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise


def fetch_models(
    dest: Path | None = None,
    ref: str | None = None,
    kinds: list[str] | None = None,
    get: Getter = http_get,
) -> FetchReport:
    """Download the library into ``dest`` (default: the shared folder). Existing files are replaced.

    One failing file does not stop the others; it is listed in ``report.failed``.
    """
    ref = _check_ref(default_ref() if ref is None else ref)  # only None means "default"; "" is an error
    wanted = _check_kinds(kinds)
    dest = Path(dest) if dest else default_library_dir()
    remote, skipped = list_remote_models(ref, get)
    if wanted is not None:
        remote = [m for m in remote if m[1] in wanted]
    if len(remote) > MAX_MODELS:
        raise FetchError(f"refusing to download {len(remote)} models (limit {MAX_MODELS})")
    report = FetchReport(ref=ref, dest=dest, skipped=skipped)
    for path, kind, name in remote:
        key = f"{kind}/{name}"
        url = f"https://{RAW_HOST}/{REPO}/{quote(ref, safe='')}/{quote(path)}"
        try:
            data = get(url, MAX_FILE_BYTES)
            data.decode("utf-8")  # a library model must be text
            _write_atomic(dest / kind / f"{name}.nestml", data)
        except (FetchError, UnicodeDecodeError, OSError) as exc:
            report.failed[key] = str(exc)
            continue
        report.saved.append(key)
    return report


def list_library(dest: Path | None = None, kind: str | None = None) -> list[dict]:
    dest = Path(dest) if dest else default_library_dir()
    if kind is not None and not SEGMENT_RE.match(kind):
        raise ValueError("kind must be a name such as 'neurons' or 'synapses'")
    out = []
    for f in sorted(dest.glob("*/*.nestml")):
        if SEGMENT_RE.match(f.parent.name) and SEGMENT_RE.match(f.stem) and (kind is None or f.parent.name == kind):
            out.append({"kind": f.parent.name, "name": f.stem, "size": f.stat().st_size})
    return out


def read_library_model(kind: str, name: str, dest: Path | None = None) -> str:
    if not (isinstance(kind, str) and SEGMENT_RE.match(kind) and isinstance(name, str) and SEGMENT_RE.match(name)):
        raise ValueError("kind and name must be plain names such as 'neurons' and 'iaf_psc_delta_neuron'")
    path = (Path(dest) if dest else default_library_dir()) / kind / f"{name}.nestml"
    if not path.is_file():
        raise ValueError(f"library has no {kind}/{name}; run fetch first")
    return path.read_text(encoding="utf-8")
