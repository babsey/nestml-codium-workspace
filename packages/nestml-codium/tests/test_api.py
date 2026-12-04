import pytest
from nestml_codium.core.findings import Finding
from nestml_codium.wiring import build_parts
from nestml_codium.workbench.api import create_app
from starlette.testclient import TestClient

TOKEN = "secret-token"
PORT = 8766
H = {"Authorization": f"Bearer {TOKEN}", "Host": f"127.0.0.1:{PORT}"}


@pytest.fixture
def client(tmp_path, monkeypatch):
    parts = build_parts(tmp_path)
    # keep API tests fast: the real validator is covered in test_validate.py
    monkeypatch.setattr(
        parts.core, "check", lambda code: [Finding("error", "X", "boom", 1, 2)] if "bad" in code else []
    )
    return TestClient(create_app(parts.core, TOKEN, PORT), base_url=f"http://127.0.0.1:{PORT}")


def test_requires_token(client):
    assert client.get("/api/models", headers={"Host": H["Host"]}).status_code == 401
    assert client.get("/api/models", headers={**H, "Authorization": "Bearer nope"}).status_code == 401


def test_vocabulary_is_the_spec_and_needs_the_token(client):
    assert client.get("/api/vocabulary", headers={"Host": H["Host"]}).status_code == 401
    data = client.get("/api/vocabulary", headers=H).json()["data"]
    assert {"blocks", "keywords", "types", "atoms", "units", "nestml_version"} <= set(data)
    assert "state" in data["blocks"] and "kernel" in data["keywords"] and "integer" in data["types"]
    assert "uV" in data["units"] and "True" in data["atoms"]


def test_completions_can_be_limited_to_kinds(client):
    def kinds(query):
        data = client.get(f"/api/completions?{query}", headers=H).json()["data"]
        return {i["type"] for i in data}

    assert kinds("prefix=m") >= {"keyword", "function", "unit"}
    assert kinds("prefix=m&types=unit") == {"unit"}
    assert kinds("prefix=s&types=type,unit") == {"type", "unit"}
    bad = client.get("/api/completions?prefix=m&types=nonsense", headers=H)
    assert bad.status_code == 400 and "types must be a list of" in bad.json()["message"]


def test_rejects_bad_host_and_origin(client):
    assert client.get("/api/models", headers={**H, "Host": "evil.com"}).status_code == 403
    assert client.get("/api/models", headers={**H, "Origin": "http://evil.com"}).status_code == 403


def test_save_read_history_roundtrip(client):
    r = client.post("/api/save", headers=H, json={"id": "iaf", "code": "model a:\n"})
    assert r.json()["data"]["id"] == "iaf" and r.json()["data"]["version"] == 1 and "hash" in r.json()["data"]
    assert client.get("/api/models/iaf", headers=H).json()["data"]["code"] == "model a:\n"
    assert client.get("/api/models", headers=H).json()["data"] == [{"id": "iaf", "latest": 1, "validated": True}]
    assert client.get("/api/history/iaf", headers=H).json()["data"][0]["version"] == 1


def test_the_model_list_says_whether_the_latest_version_passed_the_check(client):
    def listed():
        return {m["id"]: m for m in client.get("/api/models", headers=H).json()["data"]}

    client.post("/api/save", headers=H, json={"id": "good", "code": "model good:\n"})
    client.post("/api/save", headers=H, json={"id": "bad", "code": "bad"})
    assert listed()["good"] == {"id": "good", "latest": 1, "validated": True}
    assert listed()["bad"]["validated"] is False
    client.post("/api/save", headers=H, json={"id": "good", "code": "bad", "base_version": 1})
    assert listed()["good"]["validated"] is False  # the newest version is the one that counts
    history = client.get("/api/history/good", headers=H).json()["data"]
    assert [(v["version"], v["validated"]) for v in history] == [(1, True), (2, False)]


def test_delete_a_version_or_a_model_over_http(client):
    for code in ("model a:\n", "model b:\n"):
        client.post("/api/save", headers=H, json={"id": "gone", "code": code})
    deleted = client.post("/api/delete", headers=H, json={"id": "gone", "version": 2}).json()
    assert deleted["ok"] and deleted["data"]["version"] == 2
    assert client.get("/api/models", headers=H).json()["data"][0]["latest"] == 1
    assert client.post("/api/delete", headers=H, json={"id": "gone"}).json()["ok"]
    assert client.get("/api/models", headers=H).json()["data"] == []


def test_delete_is_guarded_and_validates_its_input(client):
    assert client.post("/api/delete", headers={"Host": H["Host"]}, json={"id": "x"}).status_code == 401
    assert client.post("/api/delete", headers=H, json={"id": "../x"}).status_code == 400
    assert client.post("/api/delete", headers=H, json={"id": "nope"}).status_code == 400
    assert client.post("/api/delete", headers=H, json={"id": "nope", "version": "x"}).status_code == 400


def test_save_can_rewrite_the_latest_version_in_place(client):
    first = client.post("/api/save", headers=H, json={"id": "inplace", "code": "model a:\n"}).json()["data"]
    assert len(first["hash"]) == 64
    shown = client.get("/api/models/inplace", headers=H).json()["data"]
    assert shown["hash"] == first["hash"]
    again = client.post(
        "/api/save",
        headers=H,
        json={"id": "inplace", "code": "bad", "base_version": 1, "overwrite": True, "base_hash": shown["hash"]},
    ).json()["data"]
    assert again["version"] == 1 and again["hash"] != first["hash"]
    assert [v["version"] for v in client.get("/api/history/inplace", headers=H).json()["data"]] == [1]
    assert (
        client.get("/api/models", headers=H).json()["data"][0]["validated"] is False
    )  # checked again after the rewrite


def test_an_overwriting_save_of_a_stale_text_is_refused_with_409_and_a_diff(client):
    client.post("/api/save", headers=H, json={"id": "inplace", "code": "model a:\n"})
    r = client.post(
        "/api/save",
        headers=H,
        json={"id": "inplace", "code": "mine", "base_version": 1, "overwrite": True, "base_hash": "0" * 64},
    )
    assert r.status_code == 409 and "changed since you opened" in r.json()["message"] and "+mine" in r.json()["diff"]
    assert client.get("/api/models/inplace", headers=H).json()["data"]["code"] == "model a:\n"


@pytest.mark.parametrize(
    "payload",
    [
        {"overwrite": "yes", "base_version": 1},
        {"overwrite": True},  # needs the version it was made from
        {"overwrite": True, "base_version": 1, "base_hash": 5},
    ],
)
def test_an_overwriting_save_validates_its_input(client, payload):
    client.post("/api/save", headers=H, json={"id": "inplace", "code": "model a:\n"})
    r = client.post("/api/save", headers=H, json={"id": "inplace", "code": "x", **payload})
    assert r.status_code == 400


def test_conflict_is_409_with_diff(client):
    client.post("/api/save", headers=H, json={"id": "iaf", "code": "a\n"})
    client.post("/api/save", headers=H, json={"id": "iaf", "code": "b\n"})
    r = client.post("/api/save", headers=H, json={"id": "iaf", "code": "c\n", "base_version": 1})
    assert r.status_code == 409 and r.json()["kind"] == "conflict" and "diff" in r.json()


@pytest.mark.parametrize(
    "payload", [{"id": "../x", "code": "a"}, {"id": "ok", "code": 5}, {"id": "ok", "code": "a", "base_version": "1"}]
)
def test_invalid_input_is_400(client, payload):
    assert client.post("/api/save", headers=H, json=payload).status_code == 400


def test_non_object_body_is_400(client):
    assert client.post("/api/check", headers=H, json=[1]).status_code == 400


def test_check_and_completions(client):
    assert client.post("/api/check", headers=H, json={"code": "bad"}).json()["data"][0]["line"] == 1
    labels = [i["label"] for i in client.get("/api/completions?prefix=sta", headers=H).json()["data"]]
    assert "state" in labels


@pytest.fixture
def library_client(tmp_path):
    """Library in a temp folder: the default folder is the user's real one and must never be touched."""
    lib = tmp_path / "lib"
    (lib / "neurons").mkdir(parents=True)
    (lib / "synapses").mkdir()
    (lib / "neurons" / "iaf_psc_delta_neuron.nestml").write_text("model a:\n")
    (lib / "synapses" / "stdp_synapse.nestml").write_text("model b:\n")
    parts = build_parts(tmp_path / "ws", library_dir=lib)
    return TestClient(create_app(parts.core, TOKEN, PORT), base_url=f"http://127.0.0.1:{PORT}")


def test_library_list_and_read(library_client):
    everything = library_client.get("/api/library", headers=H).json()["data"]
    assert [(i["kind"], i["name"]) for i in everything] == [
        ("neurons", "iaf_psc_delta_neuron"),
        ("synapses", "stdp_synapse"),
    ]
    only = library_client.get("/api/library?kind=synapses", headers=H).json()["data"]
    assert [i["name"] for i in only] == ["stdp_synapse"]
    model = library_client.get("/api/library/neurons/iaf_psc_delta_neuron", headers=H).json()["data"]
    assert model == {"kind": "neurons", "name": "iaf_psc_delta_neuron", "code": "model a:\n"}


def test_library_errors_and_guards(library_client):
    assert library_client.get("/api/library/neurons/missing", headers=H).status_code == 400
    assert library_client.get("/api/library/neurons/..%2F..%2Fx", headers=H).status_code in (400, 404)
    assert library_client.get("/api/library?kind=../x", headers=H).status_code == 400
    assert library_client.get("/api/library", headers={"Host": H["Host"]}).status_code == 401


def test_unknown_api_path_is_a_json_404_not_plain_text(client):
    r = client.get("/api/does-not-exist", headers=H)
    assert r.status_code == 404 and r.json()["kind"] == "not_found" and "restart" in r.json()["message"]
    assert client.post("/api/does-not-exist", headers=H, json={}).json()["kind"] == "not_found"
    assert client.get("/api/does-not-exist", headers={"Host": H["Host"]}).status_code == 401  # still guarded


@pytest.fixture
def generation_client(tmp_path, monkeypatch):
    """A client whose core answers generation checks from a fake (the real check is tested in test_generation.py)."""
    parts = build_parts(tmp_path)
    calls = []

    def fake(code):
        calls.append(code)
        return {"target": "python_standalone", "verdict": "generated", "findings": [], "detail": None, "cached": False}

    def fake_python(code):
        calls.append(("python", code))
        return {"verdict": "generated", "findings": [], "detail": None, "files": [{"name": "m.py", "code": "x = 1\n"}]}

    monkeypatch.setattr(parts.core, "check_generation", fake)
    monkeypatch.setattr(parts.core, "generated_python", fake_python)
    return TestClient(create_app(parts.core, TOKEN, PORT), base_url=f"http://127.0.0.1:{PORT}"), calls


def test_generation_check_over_http_returns_the_report(generation_client):
    client, calls = generation_client
    response = client.post("/api/generation", headers=H, json={"code": "model m:\n"})
    assert response.status_code == 200 and response.json()["ok"] is True
    assert response.json()["data"]["verdict"] == "generated" and calls == ["model m:\n"]


def test_generation_check_is_guarded_and_validates_its_input(generation_client):
    client, calls = generation_client
    assert client.post("/api/generation", headers={"Host": H["Host"]}, json={"code": "x"}).status_code == 401
    assert (
        client.post("/api/generation", headers={**H, "Origin": "http://evil.com"}, json={"code": "x"}).status_code
        == 403
    )
    assert client.post("/api/generation", headers=H, json=[1]).status_code == 400
    assert client.get("/api/generation", headers=H).status_code in (404, 405)  # POST only
    assert calls == []  # none of the rejected requests reached the check


def test_generation_check_turns_bad_code_into_a_400(tmp_path):
    parts = build_parts(tmp_path)  # the real check: it rejects a non-string before starting any process
    client = TestClient(create_app(parts.core, TOKEN, PORT), base_url=f"http://127.0.0.1:{PORT}")
    response = client.post("/api/generation", headers=H, json={"code": 123})
    assert response.status_code == 400 and response.json()["kind"] == "invalid"


def test_environment_route_gives_the_nestml_part_only_and_is_guarded(client):
    assert client.get("/api/environment", headers={"Host": H["Host"]}).status_code == 401
    data = client.get("/api/environment", headers=H).json()["data"]
    assert set(data) >= {"version", "ready", "problem", "supported", "warning"}
    assert data["ready"] is True and data["supported"] is True
    assert "dir" not in data and "workspace" not in data


@pytest.fixture
def characterisation_client(tmp_path, monkeypatch):
    """A client whose core answers characterisations from a fake (the real run is tested in test_characterise.py)."""
    parts = build_parts(tmp_path)
    calls = []

    def fake(code, options=None):
        calls.append((code, options))
        return {"verdict": "ok", "detail": None, "findings": [], "psp": [], "pulse": None, "fi": None}

    monkeypatch.setattr(parts.core, "characterisation", fake)
    return TestClient(create_app(parts.core, TOKEN, PORT), base_url=f"http://127.0.0.1:{PORT}"), calls


def test_characterisation_over_http_returns_the_result_and_passes_the_options(characterisation_client):
    client, calls = characterisation_client
    response = client.post("/api/characterisation", headers=H, json={"code": "model m:\n", "options": {"step": 0.2}})
    assert response.status_code == 200 and response.json()["data"]["verdict"] == "ok"
    assert calls == [("model m:\n", {"step": 0.2})]


def test_characterisation_is_guarded_and_validates_its_input(characterisation_client):
    client, calls = characterisation_client
    assert client.post("/api/characterisation", headers={"Host": H["Host"]}, json={"code": "x"}).status_code == 401
    bad_origin = {**H, "Origin": "http://evil.com"}
    assert client.post("/api/characterisation", headers=bad_origin, json={"code": "x"}).status_code == 403
    assert client.post("/api/characterisation", headers=H, json=[1]).status_code == 400
    assert client.get("/api/characterisation", headers=H).status_code in (404, 405)  # POST only
    assert calls == []


def test_a_bad_setting_over_http_is_a_400_not_a_crash(tmp_path):
    parts = build_parts(tmp_path)  # the real core: the settings are checked before any process starts
    client = TestClient(create_app(parts.core, TOKEN, PORT), base_url=f"http://127.0.0.1:{PORT}")
    response = client.post("/api/characterisation", headers=H, json={"code": "model m:\n", "options": {"step": -1}})
    assert response.status_code == 400 and response.json()["kind"] == "invalid"


def test_stored_characterisation_over_http_is_a_look_that_never_runs(tmp_path, monkeypatch):
    parts = build_parts(tmp_path)
    client = TestClient(create_app(parts.core, TOKEN, PORT), base_url=f"http://127.0.0.1:{PORT}")
    monkeypatch.setattr(parts.core.characterise, "_events", lambda *a, **k: pytest.fail("a look must not run anything"))
    body = {"code": "model m:\n", "options": {"step": 0.2}}
    response = client.post("/api/characterisation/stored", headers=H, json=body)
    assert response.status_code == 200 and response.json() == {"ok": True, "data": None}  # nothing stored: null
    assert client.post("/api/characterisation/stored", headers={"Host": H["Host"]}, json=body).status_code == 401
    bad_origin = {**H, "Origin": "http://evil.com"}
    assert client.post("/api/characterisation/stored", headers=bad_origin, json=body).status_code == 403
    assert (
        client.post("/api/characterisation/stored", headers=H, json={"code": "x", "options": {"step": -1}}).status_code
        == 400
    )
    assert client.get("/api/characterisation/stored", headers=H).status_code in (404, 405)


def test_the_files_of_the_results_are_in_the_workspace_and_do_not_show_up_as_models(tmp_path):
    parts = build_parts(tmp_path)
    parts.core.characterise._store.put("0" * 64, {"verdict": "ok"})
    assert (parts.core.workspace.root / ".characterisation" / ("0" * 64 + ".json")).is_file()
    assert parts.core.models() == []


def test_the_stream_of_a_characterisation_is_one_event_a_line_and_the_parts_come_as_they_are_made(
    tmp_path, monkeypatch
):
    import json

    parts = build_parts(tmp_path)
    client = TestClient(create_app(parts.core, TOKEN, PORT), base_url=f"http://127.0.0.1:{PORT}")
    sent = [
        {"part": "meta", "data": {"verdict": "ok", "model": "m"}},
        {"part": "psp", "data": []},
        {"part": "end"},
    ]
    monkeypatch.setattr(parts.core.characterise, "_events", lambda code, options, parts, state: iter(sent))
    response = client.post("/api/characterisation/stream", headers=H, json={"code": "model m:\n", "options": {}})
    assert response.status_code == 200 and response.headers["content-type"].startswith("application/x-ndjson")
    lines = [json.loads(x) for x in response.text.splitlines()]
    assert all(x["ok"] is True for x in lines)
    assert [x["data"]["part"] for x in lines] == [
        "meta",
        "psp",
        "meta",
    ]  # the last is the time it took; "end" is not sent
    assert lines[-1]["data"]["data"]["cached"] is False


def test_the_stream_is_guarded_and_a_bad_request_is_a_400_before_any_event(tmp_path):
    client = TestClient(create_app(build_parts(tmp_path).core, TOKEN, PORT), base_url=f"http://127.0.0.1:{PORT}")
    url = "/api/characterisation/stream"
    assert client.post(url, headers={"Host": H["Host"]}, json={"code": "x"}).status_code == 401
    assert client.post(url, headers={**H, "Origin": "http://evil.com"}, json={"code": "x"}).status_code == 403
    assert client.post(url, headers=H, json=[1]).status_code == 400
    bad = client.post(url, headers=H, json={"code": "model m:\n", "options": {"step": -1}})
    assert bad.status_code == 400 and bad.json()["kind"] == "invalid"
    assert client.post(url, headers=H, json={"code": 5}).status_code == 400
    assert client.get(url, headers=H).status_code in (404, 405)


def test_the_run_behind_a_stream_is_cancelled_and_closed_when_the_response_ends(tmp_path, monkeypatch):
    """So that a client that goes away (Stop, another model) does not leave the worker running and the lock held."""
    parts = build_parts(tmp_path)
    client = TestClient(create_app(parts.core, TOKEN, PORT), base_url=f"http://127.0.0.1:{PORT}")
    calls = []

    class FakeRun:
        def __init__(self):
            self._events = iter([{"part": "meta", "data": {"verdict": "ok"}}, {"part": "psp", "data": []}])

        def __iter__(self):
            return self

        def __next__(self):
            return next(self._events)

        def cancel(self):
            calls.append("cancel")

        def close(self):
            calls.append("close")

    monkeypatch.setattr(parts.core, "characterisation_stream", lambda code, options=None, parts=None: FakeRun())
    response = client.post("/api/characterisation/stream", headers=H, json={"code": "model m:\n"})
    assert response.status_code == 200 and len(response.text.splitlines()) == 2
    assert (
        "cancel" in calls and calls[-1] == "close"
    )  # cancelled when the stream ended, closed at the end of the response


def test_the_parts_of_a_stream_are_checked_and_passed_on(tmp_path, monkeypatch):
    parts = build_parts(tmp_path)
    client = TestClient(create_app(parts.core, TOKEN, PORT), base_url=f"http://127.0.0.1:{PORT}")
    url = "/api/characterisation/stream"
    for bad in ("fi", ["nope"], [1]):
        response = client.post(url, headers=H, json={"code": "model m:\n", "options": {}, "parts": bad})
        assert response.status_code == 400 and response.json()["kind"] == "invalid", bad
    asked = []

    def fake(code, options, wanted, state):
        asked.append(wanted)
        return iter([{"part": "end"}])

    monkeypatch.setattr(parts.core.characterise, "_events", fake)
    assert client.post(url, headers=H, json={"code": "model m:\n", "parts": ["fi", "psp"]}).status_code == 200
    assert client.post(url, headers=H, json={"code": "model m:\n"}).status_code == 200
    assert asked == [
        ["psp", "fi"],
        ["psp", "train", "mix", "sweep", "pulse", "ramp", "noise", "fi", "screen"],
    ]  # in the order they are made; none: all


def test_the_generated_python_over_http_is_the_files_and_is_guarded_like_the_check(generation_client):
    client, calls = generation_client
    response = client.post("/api/python", headers=H, json={"code": "model m:\n"})
    assert response.status_code == 200 and response.json()["data"]["files"] == [{"name": "m.py", "code": "x = 1\n"}]
    assert calls == [("python", "model m:\n")]
    assert client.post("/api/python", headers={"Host": H["Host"]}, json={"code": "x"}).status_code == 401
    assert client.post("/api/python", headers={**H, "Origin": "http://evil.com"}, json={"code": "x"}).status_code == 403
    assert client.post("/api/python", headers=H, json=[1]).status_code == 400
    assert client.get("/api/python", headers=H).status_code in (404, 405)
    assert len(calls) == 1  # the rejected requests did not reach the generation
