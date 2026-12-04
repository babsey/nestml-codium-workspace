"""The settings dialog's server side: the settings file, the report of engine, docs and library, the fetches."""

import json
import stat
import threading

import pytest
from nestml_codium.wiring import build_parts
from nestml_codium.workbench import settings, settings_edit, setup
from nestml_codium.workbench.api import create_app
from nestml_codium.workbench.fetch_job import AlreadyRunning, FetchJob
from starlette.testclient import TestClient

TOKEN = "secret-token"
PORT = 8766
H = {"Authorization": f"Bearer {TOKEN}", "Host": f"127.0.0.1:{PORT}"}

TREE = {
    "truncated": False,
    "tree": [
        {"path": "doc/models_library/iaf_psc_delta_neuron.rst", "type": "blob"},
        {"path": "doc/nestml_language.rst", "type": "blob"},
        {"path": "models/neurons/iaf_psc_delta_neuron.nestml", "type": "blob"},
        {"path": "models/synapses/static_synapse.nestml", "type": "blob"},
    ],
}


def fake_get(url: str, max_bytes: int) -> bytes:
    if "/git/trees/" in url:
        return json.dumps(TREE).encode()
    name = url.rsplit("/", 1)[-1]
    if name.endswith(".nestml"):
        return b"model m:\n"
    return b"Lang\n====\n\nFunctions\n---------\n\nexp\n" if name == "nestml_language.rst" else b"T\n=\n\nBody\n"


def env_for(tmp_path):
    return {"HOME": str(tmp_path), "XDG_DATA_HOME": str(tmp_path / "data"), "XDG_CONFIG_HOME": str(tmp_path / "config")}


# -- where a value comes from ----------------------------------------------------------------------------------


def test_a_value_comes_from_the_command_line_then_the_environment_then_the_file_then_the_default(tmp_path):
    env = env_for(tmp_path)
    file = tmp_path / "settings.json"
    file.write_text(json.dumps({"port": 9001, "workspace": "/from/file", "library_dir": "/lib/file"}))
    got = settings.resolve({"workspace": "/from/cli"}, {**env, "NESTML_LIBRARY_DIR": "/lib/env"}, file)
    assert got.values["workspace"] == "/from/cli" and got.sources["workspace"] == "command line"
    assert got.values["library_dir"] == "/lib/env" and got.sources["library_dir"] == "environment"
    assert got.values["port"] == 9001 and got.sources["port"] == "settings file"
    assert got.values["nestml_python"] is None and got.sources["nestml_python"] == "default"
    assert got.file == file and got.file_found is True and got.problems == []
    assert settings.resolve({}, env, tmp_path / "none.json").values["port"] == settings.DEFAULT_PORT


def test_the_defaults_are_in_the_data_folder_and_the_docs_go_beside_the_library(tmp_path):
    got = settings.resolve({}, env_for(tmp_path), tmp_path / "none.json")
    data = tmp_path / "data" / "nestml"
    assert got.values["workspace"] == str(data / "models") and got.values["library_dir"] == str(data / "library")
    assert got.values["docs_dir"] == str(data / "docs") and got.file_found is False
    beside = settings.resolve({"library_dir": str(tmp_path / "mine" / "lib")}, env_for(tmp_path), tmp_path / "n.json")
    assert beside.values["docs_dir"] == str(tmp_path / "mine" / "docs")
    named = settings.resolve({"docs_dir": "/docs/here"}, env_for(tmp_path), tmp_path / "n.json")
    assert named.values["docs_dir"] == "/docs/here" and named.sources["docs_dir"] == "command line"


def test_a_bad_file_or_value_is_said_and_ignored_and_never_stops_the_app(tmp_path):
    file = tmp_path / "settings.json"
    file.write_text(json.dumps({"port": 80, "workspace": 3, "colour": "red", "docs_dir": "/ok"}))
    got = settings.resolve({}, env_for(tmp_path), file)
    assert got.values["port"] == settings.DEFAULT_PORT and got.values["docs_dir"] == "/ok"
    assert any("port" in p for p in got.problems) and any("workspace" in p for p in got.problems)
    assert any("colour: unknown" in p for p in got.problems)
    file.write_text("not json")
    assert settings.resolve({}, env_for(tmp_path), file).problems == ["the settings file is not valid JSON"]
    file.write_text("[1]")
    assert "must hold a JSON object" in settings.resolve({}, env_for(tmp_path), file).problems[0]


def test_the_locations_tell_the_dialog_each_place_and_where_it_came_from(tmp_path):
    got = settings.resolve({"workspace": "/w"}, env_for(tmp_path), tmp_path / "s.json").locations()
    assert got["workspace"] == {"path": "/w", "source": "command line"}
    assert got["port"] == {"value": settings.DEFAULT_PORT, "source": "default"}
    assert got["settings_file"] == {"path": str(tmp_path / "s.json"), "found": False}
    assert got["engine"] == {"python": None, "source": "default"}


# -- what a page may change --------------------------------------------------------------------------------------


def test_the_page_may_set_the_port_and_the_folders_and_the_file_is_private(tmp_path):
    file = tmp_path / "config" / "settings.json"
    folder = tmp_path / "models"
    folder.mkdir()
    saved = settings_edit.save(file, {"port": "9002", "workspace": str(folder)}, tmp_path, env_for(tmp_path))
    assert saved == {"port": 9002, "workspace": str(folder.resolve())}
    assert json.loads(file.read_text()) == saved and stat.S_IMODE(file.stat().st_mode) == 0o600
    # a key it was not asked about stays, and None takes a value back to the default
    file.write_text(json.dumps({**saved, "nestml_python": "/usr/bin/python3"}))
    again = settings_edit.save(file, {"port": None}, tmp_path, env_for(tmp_path))
    assert again == {"workspace": str(folder.resolve()), "nestml_python": "/usr/bin/python3"}


@pytest.mark.parametrize(
    "changes",
    [
        {"nestml_python": "/bin/sh"},  # a program: only by hand
        {"colour": "red"},
        {"port": 80},
        {"port": "many"},
        {"port": True},
        {"workspace": "relative/folder"},
        {"workspace": "/etc"},  # not in the home folder
        {"library_dir": "~/a/../b"},
        {"docs_dir": "~/.hidden/docs"},
        {},
        [1],
    ],
)
def test_anything_else_is_refused_before_anything_is_written(tmp_path, changes):
    file = tmp_path / "settings.json"
    with pytest.raises(ValueError):
        settings_edit.save(file, changes, tmp_path, env_for(tmp_path))
    assert not file.exists()


def test_a_folder_must_be_a_folder_that_exists_or_can_be_made_and_a_broken_file_is_left_alone(tmp_path):
    (tmp_path / "afile").write_text("x")
    for bad in (str(tmp_path / "afile"), str(tmp_path / "no" / "parent")):
        with pytest.raises(ValueError):
            settings_edit.save(tmp_path / "s.json", {"workspace": bad}, tmp_path, env_for(tmp_path))
    file = tmp_path / "broken.json"
    file.write_text("{oops")
    with pytest.raises(ValueError, match="not valid JSON"):
        settings_edit.save(file, {"port": 9003}, tmp_path, env_for(tmp_path))
    assert file.read_text() == "{oops"


# -- a fetch in the background -------------------------------------------------------------------------------------


def test_a_fetch_runs_in_the_background_with_a_log_and_ends_done_or_with_the_error():
    job = FetchJob("x", lambda log: (log("one"), log("two"), {"saved": 2})[2])
    assert job.status()["state"] == "idle"
    job.start()
    job.wait(5)
    done = job.status()
    assert done["state"] == "done" and done["log"] == ["one", "two"] and done["result"] == {"saved": 2}
    assert done["error"] is None and done["started_at"] and done["finished_at"]

    def broken(log):
        raise ValueError("GitHub answered 500")

    failing = FetchJob("y", broken)
    failing.start()
    failing.wait(5)
    assert failing.status()["state"] == "error" and "GitHub answered 500" in failing.status()["error"]


def test_only_one_fetch_of_a_kind_runs_at_a_time():
    release = threading.Event()
    job = FetchJob("x", lambda log: release.wait(5) and {})
    job.start()
    with pytest.raises(AlreadyRunning):
        job.start()
    assert job.status()["state"] == "running"
    release.set()
    job.wait(5)
    job.start()  # one that ended can be started again
    job.wait(5)
    assert job.status()["state"] == "done"


# -- the report and the fetches of the app ---------------------------------------------------------------------------


@pytest.fixture
def parts(tmp_path):
    file = tmp_path / "config" / "settings.json"
    resolved = settings.resolve({"workspace": str(tmp_path / "ws")}, env_for(tmp_path), file)
    return build_parts(
        tmp_path / "ws", library_dir=tmp_path / "lib", getter=fake_get, docs_dir=tmp_path / "docs", settings=resolved
    )


def test_the_report_says_what_is_missing_and_the_engine_is_the_one_that_runs(parts, tmp_path):
    report = parts.core.setup_report()
    assert report["engine"]["ok"] is True and report["engine"]["version"] and report["engine"]["minimum"] == "9.0"
    assert report["attention"] is False  # missing docs and library only leave things out
    assert (
        report["docs"]["ok"] is False and report["docs"]["models"] == 0 and "not fetched" in report["docs"]["message"]
    )
    assert report["library"]["ok"] is False and report["library"]["total"] == 0
    assert report["docs"]["folder"] == str(tmp_path / "docs") and report["library"]["folder"] == str(tmp_path / "lib")
    assert report["locations"]["workspace"]["path"] == str(tmp_path / "ws")
    assert set(report["fetches"]) == {"docs", "library"} and report["fetches"]["docs"]["state"] == "idle"


def test_an_engine_that_cannot_be_used_asks_for_attention_and_says_how_to_choose_another(parts, monkeypatch):
    bad = {
        "version": None,
        "ready": False,
        "problem": "pynestml cannot be imported",
        "supported": None,
        "warning": None,
    }
    monkeypatch.setattr(setup, "probe_nestml", lambda python: bad)
    report = parts.core.setup_report()
    assert report["attention"] is True and report["engine"]["ok"] is False
    assert (
        "NESTML_PYTHON" in report["engine"]["message"] and "pynestml cannot be imported" in report["engine"]["message"]
    )
    old = {"version": "8.2.0", "ready": True, "problem": None, "supported": False, "warning": "older than 9.0"}
    monkeypatch.setattr(setup, "probe_nestml", lambda python: old)
    report = parts.core.setup_report()
    assert report["engine"]["ok"] is False and report["engine"]["message"] == "older than 9.0"


def test_fetching_the_docs_and_the_library_makes_them_ready_and_logs_what_was_done(parts):
    parts.core.start_fetch("docs")
    parts.core.start_fetch("library")
    for name in ("docs", "library"):
        parts.core.setup.jobs[name].wait(10)
        assert parts.core.fetch_status(name)["state"] == "done", parts.core.fetch_status(name)
    report = parts.core.setup_report()
    assert (
        report["docs"]["ok"] is True
        and report["docs"]["models"] == 1
        and report["docs"]["reference"] == ["language", "functions"]
    )
    assert "1 model docs and the language reference" in report["docs"]["message"]
    assert report["library"]["ok"] is True and report["library"]["by_kind"] == {"neurons": 1, "synapses": 1}
    assert report["library"]["message"] == "1 neurons, 1 synapses."
    log = parts.core.fetch_status("library")["log"]
    assert log[0].startswith("fetching the models of NESTML v") and log[-1] == "done: 2 models"


def test_a_fetch_that_fails_says_why_and_leaves_the_folder_as_it_was(parts, tmp_path):
    def down(url, max_bytes):
        raise OSError("no network")

    parts.core._getter = down
    parts.core.start_fetch("library")
    parts.core.setup.jobs["library"].wait(10)
    status = parts.core.fetch_status("library")
    assert status["state"] == "error" and "no network" in status["error"]
    assert parts.core.setup_report()["library"]["total"] == 0
    with pytest.raises(ValueError, match="fetch one of"):
        parts.core.start_fetch("everything")


def test_the_settings_are_saved_for_the_next_start_and_only_in_the_stand_alone_app(parts, tmp_path):
    saved = parts.core.save_settings({"port": 9100})
    assert saved == {"saved": {"port": 9100}, "restart_needed": True}
    assert json.loads((tmp_path / "config" / "settings.json").read_text()) == {"port": 9100}
    with pytest.raises(ValueError, match="cannot be changed here"):
        parts.core.save_settings({"nestml_python": "/bin/sh"})
    loose = build_parts(tmp_path / "other")  # no settings: a test, the MCP server
    assert loose.core.setup_report()["locations"] is None
    with pytest.raises(ValueError, match="stand-alone"):
        loose.core.save_settings({"port": 9100})


# -- over HTTP --------------------------------------------------------------------------------------------


@pytest.fixture
def client(parts):
    return TestClient(create_app(parts.core, TOKEN, PORT), base_url=f"http://127.0.0.1:{PORT}")


def test_the_report_over_http_needs_the_token(client):
    assert client.get("/api/setup", headers={"Host": H["Host"]}).status_code == 401
    assert client.get("/api/setup", headers={**H, "Origin": "http://evil.com"}).status_code == 403
    data = client.get("/api/setup", headers=H).json()["data"]
    assert {"engine", "docs", "library", "locations", "fetches", "attention"} <= set(data)


def test_the_fetch_and_the_settings_over_http_are_guarded_and_checked(client, parts):
    for method, path, body in (
        ("POST", "/api/setup/fetch", {"what": "docs"}),
        ("POST", "/api/setup/settings", {"port": 9200}),
        ("GET", "/api/setup/fetch/docs", None),
    ):
        assert client.request(method, path, headers={"Host": H["Host"]}, json=body).status_code == 401
    started = client.post("/api/setup/fetch", headers=H, json={"what": "docs"})
    assert started.status_code == 200 and started.json()["data"]["state"] in ("running", "done")
    parts.core.setup.jobs["docs"].wait(10)
    assert client.get("/api/setup/fetch/docs", headers=H).json()["data"]["state"] == "done"
    assert client.post("/api/setup/fetch", headers=H, json={"what": "nothing"}).status_code == 400
    assert client.get("/api/setup/fetch/nothing", headers=H).status_code == 400
    assert client.post("/api/setup/settings", headers=H, json={"nestml_python": "/bin/sh"}).status_code == 400
    assert client.post("/api/setup/settings", headers=H, json={"port": 9200}).json()["data"]["saved"] == {"port": 9200}


def test_a_second_fetch_while_one_runs_is_a_conflict(client, parts):
    release = threading.Event()
    parts.core.setup.jobs["library"] = FetchJob("library", lambda log: release.wait(5) and {})
    assert client.post("/api/setup/fetch", headers=H, json={"what": "library"}).status_code == 200
    again = client.post("/api/setup/fetch", headers=H, json={"what": "library"})
    assert again.status_code == 409 and again.json()["kind"] == "conflict"
    release.set()
    parts.core.setup.jobs["library"].wait(5)


def test_the_settings_file_is_found_when_it_is_made_after_the_start(tmp_path):
    resolved = settings.resolve({}, env_for(tmp_path), tmp_path / "s.json")
    assert resolved.locations()["settings_file"]["found"] is False
    (tmp_path / "s.json").write_text("{}")  # a Save from the dialog
    assert resolved.locations()["settings_file"]["found"] is True
