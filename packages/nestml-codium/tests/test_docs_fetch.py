import json

import pytest
from nestml_codium.knowledge import docs_cli
from nestml_codium.knowledge.docs_fetch import default_docs_dir, extract_section, fetch_docs, read_reference
from nestml_codium.knowledge.models_fetch import FetchError

TREE = {
    "truncated": False,
    "tree": [
        {"path": "doc/models_library/iaf_psc_delta_neuron.rst", "type": "blob"},
        {"path": "doc/models_library/stdp_synapse.rst", "type": "blob"},
        {"path": "doc/nestml_language.rst", "type": "blob"},
        {"path": "doc/models_library/iaf_psc_delta_neuron.png", "type": "blob"},  # not an rst
        {"path": "doc/models_library/bad-name.rst", "type": "blob"},  # odd name: skipped
        {"path": "doc/models_library/sub/deep.rst", "type": "blob"},  # not a plain name: skipped
        {"path": "doc/other/page.rst", "type": "blob"},  # outside models_library
        {"path": "models/neurons/x.nestml", "type": "blob"},
    ],
}
LANGUAGE = b"Lang\n====\n\nFunctions\n---------\n\nexp\n"
RST = b"iaf_psc_delta\n=============\n\nDescription\n-----------\n\nA ``leaky`` neuron.\n"


def fake(tree=None, bodies=None):
    urls: list[str] = []

    def get(url: str, max_bytes: int) -> bytes:
        urls.append(url)
        if "/git/trees/" in url:
            return json.dumps(TREE if tree is None else tree).encode()
        name = url.rsplit("/", 1)[-1]
        body = (bodies or {}).get(name, LANGUAGE if name == "nestml_language.rst" else RST)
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


MD = "# T\n\n## Functions\n\n```\n# not a heading\n```\n\n### Sub\n\ntext\n\n## Next\n\nother\n"


def test_extract_section_stops_at_the_next_heading_of_its_level_and_ignores_code():
    section = extract_section(MD, "Functions")
    assert section.startswith("## Functions") and "# not a heading" in section and "### Sub" in section
    assert "Next" not in section and "other" not in section
    assert extract_section(MD, "Missing") is None


def test_language_reference_and_functions_are_written(tmp_path):
    tree = {"truncated": False, "tree": [{"path": "doc/nestml_language.rst", "type": "blob"}]}
    rst = b"Lang\n====\n\nFunctions\n---------\n\nexp\n\nLoops\n-----\n\nfor\n"
    report = fetch_docs(tmp_path, "v9.0.1", fake(tree=tree, bodies={"nestml_language.rst": rst}))
    assert report.reference == ["language", "functions"] and not report.failed
    assert "for" in read_reference("language", tmp_path)
    functions = read_reference("functions", tmp_path)
    assert "exp" in functions and "for" not in functions
    with pytest.raises(ValueError, match="one of"):
        read_reference("../x", tmp_path)


def test_missing_functions_section_is_reported(tmp_path):
    tree = {"truncated": False, "tree": [{"path": "doc/nestml_language.rst", "type": "blob"}]}
    report = fetch_docs(tmp_path, "v9.0.1", fake(tree=tree, bodies={"nestml_language.rst": b"Lang\n====\n\ntext\n"}))
    assert report.reference == ["language"] and "functions" in report.failed


def test_list_table_becomes_a_markdown_table():
    from nestml_codium.knowledge.rst import rst_to_md

    rst = (
        "Intro\n\n.. list-table::\n   :header-rows: 1\n\n   * - Name\n     - Parameters\n     - Description\n"
        "   * - `min`\n     - x, y\n     - Returns the minimum\n       of x and y.\n"
        "   * - `resolution`\n     -\n     - The time step.\n"
    )
    lines = rst_to_md(rst).splitlines()
    assert "| Name | Parameters | Description |" in lines and "| --- | --- | --- |" in lines
    assert "| `min` | x, y | Returns the minimum of x and y. |" in lines
    assert "| `resolution` |  | The time step. |" in lines


def test_the_9_0_0_layout_is_found(tmp_path):
    tree = {"truncated": False, "tree": [{"path": "doc/nestml_language/nestml_language_concepts.rst", "type": "blob"}]}
    rst = b"Lang\n====\n\nFunctions\n---------\n\nexp\n"
    get = fake(tree=tree, bodies={"nestml_language_concepts.rst": rst})
    report = fetch_docs(tmp_path, "v9.0.0", get)
    assert report.reference == ["language", "functions"] and not report.failed
    assert "nestml_language/nestml_language_concepts.rst" in (tmp_path / "language.md").read_text().splitlines()[0]


def test_a_repository_without_a_language_reference_is_reported_not_skipped(tmp_path):
    tree = {"truncated": False, "tree": [{"path": "doc/models_library/stdp_synapse.rst", "type": "blob"}]}
    report = fetch_docs(tmp_path, "v9.0.1", fake(tree=tree))
    assert report.saved == ["stdp_synapse"] and report.reference == []
    assert "no language reference" in report.failed["language"]
