"""Parameter presets: named values kept beside the versions of a model."""

import pytest
from nestml_codium.core.presets import MAX_PRESETS, Presets
from nestml_codium.core.workspace import ConflictError, Workspace
from nestml_codium.wiring import build_parts
from nestml_codium.workbench.api import create_app
from starlette.testclient import TestClient

TOKEN = "secret-token"
PORT = 8766
H = {"Authorization": f"Bearer {TOKEN}", "Host": f"127.0.0.1:{PORT}"}
CODE = "model m:\n    parameters:\n        tau_m ms = 10 ms\n"


@pytest.fixture
def presets(tmp_path):
    workspace = Workspace(tmp_path)
    workspace.save("m", CODE)
    return Presets(workspace)


def test_a_preset_is_kept_beside_the_model_and_listed_by_name(presets, tmp_path):
    presets.save("m", "slow", {"tau_m": "30 ms", "C_m": " 250 pF "})
    presets.save("m", "Fast", {"tau_m": "5 ms"})
    assert presets.list("m") == [
        {"name": "Fast", "values": {"tau_m": "5 ms"}},
        {"name": "slow", "values": {"tau_m": "30 ms", "C_m": "250 pF"}},
    ]
    assert (tmp_path / "m" / "presets" / "slow.json").is_file()
    assert presets.workspace.list_models() == [{"id": "m", "latest": 1}]  # the folder is not a model or a version
    assert presets.workspace.versions("m") == [1]


def test_a_preset_is_not_replaced_unless_asked_to(presets):
    presets.save("m", "a", {"tau_m": "1 ms"})
    with pytest.raises(ConflictError, match="already"):
        presets.save("m", "a", {"tau_m": "2 ms"})
    assert presets.list("m")[0]["values"] == {"tau_m": "1 ms"}
    presets.save("m", "a", {"tau_m": "2 ms"}, overwrite=True)
    assert presets.list("m")[0]["values"] == {"tau_m": "2 ms"}


@pytest.mark.parametrize(
    "name",
    ["", " ", ".hidden", "../up", "a/b", "x" * 41, 3, None],
)
def test_a_name_that_is_no_plain_file_name_is_refused(presets, name):
    with pytest.raises(ValueError):
        presets.save("m", name, {"tau_m": "1 ms"})


@pytest.mark.parametrize(
    "values",
    [
        None,
        {},
        [],
        {"1bad": "1"},
        {"a b": "1"},
        {"tau_m": 3},
        {"tau_m": ""},
        {"tau_m": "1 ms # x"},
        {"tau_m": "1\nupdate:"},
        {"tau_m": "@x"},
        {"tau_m": "9" * 201},
        {f"p{i}": "1" for i in range(201)},
    ],
)
def test_values_that_could_not_go_into_a_line_of_the_model_are_refused(presets, values):
    with pytest.raises(ValueError):
        presets.save("m", "a", values)
    assert presets.list("m") == []


def test_only_a_model_in_the_workspace_has_presets_and_the_id_is_checked(presets):
    for bad in ("nothing", "../m", "", "m/presets"):
        with pytest.raises(ValueError):
            presets.list(bad)
        with pytest.raises(ValueError):
            presets.save(bad, "a", {"tau_m": "1 ms"})


def test_a_deleted_preset_goes_to_the_trash_and_presets_go_with_their_model(presets, tmp_path):
    presets.save("m", "a", {"tau_m": "1 ms"})
    presets.delete("m", "a")
    assert presets.list("m") == []
    assert [p.name for p in (tmp_path / ".trash").glob("*/*.json")] == ["a.json"]
    with pytest.raises(ValueError, match="unknown preset"):
        presets.delete("m", "a")
    presets.save("m", "b", {"tau_m": "1 ms"})
    presets.workspace.delete("m")
    assert list((tmp_path / ".trash").glob("*/m/presets/b.json"))


def test_a_file_that_cannot_be_read_is_left_out_and_there_is_a_limit(presets, tmp_path, monkeypatch):
    presets.save("m", "good", {"tau_m": "1 ms"})
    (tmp_path / "m" / "presets" / "broken.json").write_text("{oops")
    (tmp_path / "m" / "presets" / "odd.json").write_text('{"values": {"tau_m": "1 # x"}}')
    assert [p["name"] for p in presets.list("m")] == ["good"]
    from nestml_codium.core import presets as module

    monkeypatch.setattr(module, "MAX_PRESETS", 3)
    with pytest.raises(ValueError, match="at most"):
        presets.save("m", "more", {"tau_m": "1 ms"})
    assert MAX_PRESETS == 100


# -- over HTTP --------------------------------------------------------------------------------------------


@pytest.fixture
def client(tmp_path):
    parts = build_parts(tmp_path)
    parts.core.workspace.save("m", CODE)
    return TestClient(create_app(parts.core, TOKEN, PORT), base_url=f"http://127.0.0.1:{PORT}")


def test_presets_over_http_are_guarded(client):
    for method, path, body in (
        ("GET", "/api/presets/m", None),
        ("POST", "/api/presets/save", {"id": "m", "name": "a", "values": {"tau_m": "1 ms"}}),
        ("POST", "/api/presets/delete", {"id": "m", "name": "a"}),
    ):
        assert client.request(method, path, headers={"Host": H["Host"]}, json=body).status_code == 401
        evil = {**H, "Origin": "http://evil.com"}
        assert client.request(method, path, headers=evil, json=body).status_code == 403
    assert client.get("/api/presets/m", headers=H).json()["data"] == []


def test_presets_are_saved_listed_and_deleted_over_http(client):
    body = {"id": "m", "name": "a", "values": {"tau_m": "1 ms"}}
    assert client.post("/api/presets/save", headers=H, json=body).status_code == 200
    again = client.post("/api/presets/save", headers=H, json=body)
    assert again.status_code == 409 and again.json()["kind"] == "conflict"
    assert client.post("/api/presets/save", headers=H, json={**body, "overwrite": True}).status_code == 200
    assert [p["name"] for p in client.get("/api/presets/m", headers=H).json()["data"]] == ["a"]
    assert client.post("/api/presets/delete", headers=H, json={"id": "m", "name": "a"}).status_code == 200
    assert client.get("/api/presets/m", headers=H).json()["data"] == []
    assert client.get("/api/presets/nothing", headers=H).status_code == 400
    assert client.post("/api/presets/save", headers=H, json=[1]).status_code == 400
