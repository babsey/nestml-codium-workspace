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


def test_rejects_bad_host_and_origin(client):
    assert client.get("/api/models", headers={**H, "Host": "evil.com"}).status_code == 403
    assert client.get("/api/models", headers={**H, "Origin": "http://evil.com"}).status_code == 403


def test_save_read_history_roundtrip(client):
    r = client.post("/api/save", headers=H, json={"id": "iaf", "code": "model a:\n"})
    assert r.json() == {"ok": True, "data": {"id": "iaf", "version": 1}}
    assert client.get("/api/models/iaf", headers=H).json()["data"]["code"] == "model a:\n"
    assert client.get("/api/models", headers=H).json()["data"] == [{"id": "iaf", "latest": 1}]
    assert client.get("/api/history/iaf", headers=H).json()["data"][0]["version"] == 1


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
