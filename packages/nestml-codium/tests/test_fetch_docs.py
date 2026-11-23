import json

import pytest
from nestml_codium.library import docs_cli
from nestml_codium.library.fetch import FetchError
from nestml_codium.library.fetch_docs import default_docs_dir, fetch_docs

TREE = {
    "truncated": False,
    "tree": [
        {"path": "doc/models_library/iaf_psc_delta_neuron.rst", "type": "blob"},
        {"path": "doc/models_library/stdp_synapse.rst", "type": "blob"},
        {"path": "doc/models_library/iaf_psc_delta_neuron.png", "type": "blob"},  # not an rst
        {"path": "doc/models_library/bad-name.rst", "type": "blob"},  # odd name: skipped
        {"path": "doc/models_library/sub/deep.rst", "type": "blob"},  # not a plain name: skipped
        {"path": "doc/other/page.rst", "type": "blob"},  # outside models_library
        {"path": "models/neurons/x.nestml", "type": "blob"},
    ],
}
RST = b"iaf_psc_delta\n=============\n\nDescription\n-----------\n\nA ``leaky`` neuron.\n"


def fake(tree=None, bodies=None):
    urls: list[str] = []

    def get(url: str, max_bytes: int) -> bytes:
        urls.append(url)
        if "/git/trees/" in url:
            return json.dumps(TREE if tree is None else tree).encode()
        body = (bodies or {}).get(url.rsplit("/", 1)[-1], RST)
        if isinstance(body, Exception):
            raise body
        return body

    get.urls = urls
    return get


def test_converts_model_docs_to_markdown(tmp_path):
    report = fetch_docs(tmp_path, "v9.0.1", fake())
    assert sorted(report.saved) == ["iaf_psc_delta_neuron", "stdp_synapse"]
    assert report.skipped == ["doc/models_library/bad-name.rst", "doc/models_library/sub/deep.rst"]
    text = (tmp_path / "models" / "iaf_psc_delta_neuron.md").read_text()
    assert text.startswith("> Source: https://github.com/nest/nestml/blob/v9.0.1/doc/models_library/")
    assert "# iaf_psc_delta" in text and "`leaky`" in text
    assert sorted(p.name for p in (tmp_path / "models").iterdir()) == ["iaf_psc_delta_neuron.md", "stdp_synapse.md"]


def test_one_failure_does_not_stop_the_rest(tmp_path):
    get = fake(bodies={"stdp_synapse.rst": FetchError("GitHub answered 500")})
    report = fetch_docs(tmp_path, "v9.0.1", get)
    assert report.saved == ["iaf_psc_delta_neuron"]
    assert report.failed == {"stdp_synapse": "GitHub answered 500"}


def test_only_the_two_github_hosts_are_requested(tmp_path):
    get = fake()
    fetch_docs(tmp_path, "v9.0.1", get)
    assert all(u.startswith(("https://api.github.com/", "https://raw.githubusercontent.com/")) for u in get.urls)


@pytest.mark.parametrize("ref", ["", "../x", ".hidden", "a b"])
def test_bad_ref_is_refused(tmp_path, ref):
    with pytest.raises(FetchError):
        fetch_docs(tmp_path, ref, fake())


def test_truncated_listing_is_refused(tmp_path):
    with pytest.raises(FetchError, match="too large"):
        fetch_docs(tmp_path, "v9.0.1", fake(tree={"truncated": True, "tree": []}))


def test_default_dir_honours_the_environment(monkeypatch, tmp_path):
    monkeypatch.setenv("NESTML_DOCS_DIR", str(tmp_path / "d"))
    assert default_docs_dir() == tmp_path / "d"
    monkeypatch.delenv("NESTML_DOCS_DIR")
    monkeypatch.setenv("NESTML_LIBRARY_DIR", str(tmp_path / "lib" / "library"))
    assert default_docs_dir() == tmp_path / "lib" / "docs"


def test_cli_exit_codes(monkeypatch, tmp_path, capsys):
    monkeypatch.setattr(docs_cli, "fetch_docs", lambda dest, ref: fetch_docs(dest, ref or "v9.0.1", fake()))
    assert docs_cli.main(["--dest", str(tmp_path)]) == 0
    assert "2 model docs" in capsys.readouterr().out
    monkeypatch.setattr(docs_cli, "fetch_docs", lambda dest, ref: fetch_docs(dest, "bad ref", fake()))
    assert docs_cli.main(["--dest", str(tmp_path)]) == 1
