import json

import pytest
from nestml_codium.knowledge import models_fetch
from nestml_codium.knowledge.models_fetch import (
    FetchError,
    fetch_models,
    http_get,
    list_library,
    list_remote_models,
    read_library_model,
)

TREE = {
    "truncated": False,
    "tree": [
        {"path": "models/neurons/iaf_psc_delta_neuron.nestml", "type": "blob"},
        {"path": "models/neurons/aeif_cond_exp_neuron.nestml", "type": "blob"},
        {"path": "models/synapses/stdp_synapse.nestml", "type": "blob"},
        {"path": "models/neurons/README.md", "type": "blob"},  # not a model
        {"path": "models", "type": "tree"},
        {"path": "models/neurons/sub/deep.nestml", "type": "blob"},  # too deep: skipped
        {"path": "models/neurons/bad-name.nestml", "type": "blob"},  # odd name: skipped
        {"path": "tests/nest_tests/resources/x.nestml", "type": "blob"},  # outside models/
    ],
}


class FakeGitHub:
    def __init__(self, tree=None, bodies=None):
        self.tree = TREE if tree is None else tree
        self.bodies = bodies or {}
        self.urls: list[str] = []

    def __call__(self, url: str, max_bytes: int) -> bytes:
        self.urls.append(url)
        if "/git/trees/" in url:
            return json.dumps(self.tree).encode()
        name = url.rsplit("/", 1)[-1]
        if name in self.bodies:
            body = self.bodies[name]
            if isinstance(body, Exception):
                raise body
            return body
        return f"model {name.removesuffix('.nestml')}:\n".encode()


def test_lists_only_models_two_levels_deep():
    found, skipped = list_remote_models("v9.0.1", FakeGitHub())
    assert [(k, n) for _, k, n in found] == [
        ("neurons", "aeif_cond_exp_neuron"),
        ("neurons", "iaf_psc_delta_neuron"),
        ("synapses", "stdp_synapse"),
    ]
    assert sorted(skipped) == ["models/neurons/bad-name.nestml", "models/neurons/sub/deep.nestml"]


def library_files(root):
    return sorted(str(p.relative_to(root)) for p in root.rglob("*") if p.is_file())


def test_library_folder_holds_only_nestml_files(tmp_path):
    report = fetch_models(tmp_path, ref="v9.0.1", get=FakeGitHub())
    assert report.saved == ["neurons/aeif_cond_exp_neuron", "neurons/iaf_psc_delta_neuron", "synapses/stdp_synapse"]
    assert (tmp_path / "neurons" / "iaf_psc_delta_neuron.nestml").read_text() == "model iaf_psc_delta_neuron:\n"
    assert library_files(tmp_path) == [
        "neurons/aeif_cond_exp_neuron.nestml",
        "neurons/iaf_psc_delta_neuron.nestml",
        "synapses/stdp_synapse.nestml",
    ]  # no manifest, no temp files


def test_failed_downloads_leave_no_stray_files(tmp_path):
    bodies = {"stdp_synapse.nestml": FetchError("boom"), "aeif_cond_exp_neuron.nestml": b"\xff\xfe"}
    fetch_models(tmp_path, ref="v9.0.1", get=FakeGitHub(bodies=bodies))
    assert library_files(tmp_path) == ["neurons/iaf_psc_delta_neuron.nestml"]


def test_kind_filter_and_urls(tmp_path):
    gh = FakeGitHub()
    report = fetch_models(tmp_path, ref="v9.0.1", kinds=["synapses"], get=gh)
    assert report.saved == ["synapses/stdp_synapse"]
    assert gh.urls[-1] == "https://raw.githubusercontent.com/nest/nestml/v9.0.1/models/synapses/stdp_synapse.nestml"
    assert not (tmp_path / "neurons").exists()


def test_one_failure_does_not_stop_the_rest(tmp_path):
    bodies = {"stdp_synapse.nestml": FetchError("GitHub answered 404"), "aeif_cond_exp_neuron.nestml": b"\xff\xfe"}
    report = fetch_models(tmp_path, ref="v9.0.1", get=FakeGitHub(bodies=bodies))
    assert report.saved == ["neurons/iaf_psc_delta_neuron"]
    assert set(report.failed) == {"synapses/stdp_synapse", "neurons/aeif_cond_exp_neuron"}
    assert not (tmp_path / "neurons" / "aeif_cond_exp_neuron.nestml").exists()


@pytest.mark.parametrize("ref", ["", "../x", "a/b", "a b", "..", ".hidden", "x" * 101])
def test_bad_refs_rejected_before_any_request(tmp_path, ref):
    gh = FakeGitHub()
    with pytest.raises(FetchError):
        fetch_models(tmp_path, ref=ref, get=gh)
    assert gh.urls == []


def test_bad_kinds_rejected(tmp_path):
    with pytest.raises(FetchError):
        fetch_models(tmp_path, ref="v1", kinds=["../etc"], get=FakeGitHub())


def test_truncated_or_garbled_listing_is_an_error(tmp_path):
    with pytest.raises(FetchError, match="truncated"):
        fetch_models(tmp_path, ref="v1", get=FakeGitHub(tree={"truncated": True, "tree": []}))
    with pytest.raises(FetchError, match="unexpected"):
        fetch_models(tmp_path, ref="v1", get=FakeGitHub(tree={"nope": 1}))


def test_model_count_limit(tmp_path, monkeypatch):
    monkeypatch.setattr(models_fetch, "MAX_MODELS", 2)
    with pytest.raises(FetchError, match="limit"):
        fetch_models(tmp_path, ref="v1", get=FakeGitHub())


@pytest.mark.parametrize(
    "url", ["http://api.github.com/x", "https://evil.com/x", "https://api.github.com.evil.com/x", "file:///etc/passwd"]
)
def test_http_get_only_talks_to_allowed_https_hosts(url):
    with pytest.raises(FetchError, match="refusing"):
        http_get(url, 100)


def test_list_and_read_library(tmp_path):
    fetch_models(tmp_path, ref="v9.0.1", get=FakeGitHub())
    assert [(i["kind"], i["name"]) for i in list_library(tmp_path, "synapses")] == [("synapses", "stdp_synapse")]
    assert len(list_library(tmp_path)) == 3
    assert read_library_model("synapses", "stdp_synapse", tmp_path) == "model stdp_synapse:\n"
    for bad in [("../x", "y"), ("neurons", "../../etc/passwd"), ("neurons", "missing")]:
        with pytest.raises(ValueError):
            read_library_model(*bad, dest=tmp_path)
    with pytest.raises(ValueError):
        list_library(tmp_path, "../x")


def test_empty_library_lists_nothing(tmp_path):
    assert list_library(tmp_path / "nope") == []
