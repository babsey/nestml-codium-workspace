import pytest
from nestml_codium.wiring import build_parts
from nestml_codium.workbench.api import STATIC_DIR, create_app
from starlette.testclient import TestClient

PORT = 8766


@pytest.fixture
def client(tmp_path):
    parts = build_parts(tmp_path)
    return TestClient(create_app(parts.core, "secret-token", PORT), base_url=f"http://127.0.0.1:{PORT}")


@pytest.mark.parametrize(
    "path",
    [
        "/",
        "/index.html",
        "/app.js",
        "/app.css",
        "/layout.css",
        "/side-panel.css",
        "/tabs.css",
        "/model-list.css",
        "/diagram.css",
        "/characterisation.css",
        "/favicon.svg",
    ],
)
def test_every_static_file_must_be_revalidated(client, path):
    response = client.get(path)
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-cache"  # stored maybe, but asked about each time
    assert response.headers["etag"] and response.headers["last-modified"]


def test_an_unchanged_file_is_a_small_304(client):
    first = client.get("/app.js")
    again = client.get("/app.js", headers={"If-None-Match": first.headers["etag"]})
    assert again.status_code == 304 and again.content == b""
    assert again.headers["cache-control"] == "no-cache"


def test_a_changed_file_is_sent_again(client):
    first = client.get("/app.css")
    stale = client.get("/app.css", headers={"If-None-Match": '"not-the-current-etag"'})
    assert stale.status_code == 200 and stale.content == first.content


def test_a_missing_file_is_still_a_404(client):
    # it carries no Last-Modified, so a browser has nothing to base a cache guess on: no header is needed
    assert client.get("/no-such-file.js").status_code == 404


def test_the_served_bundle_is_the_committed_one(client):
    assert client.get("/app.js").content == (STATIC_DIR / "app.js").read_bytes()


@pytest.mark.parametrize("path", ["/my_neuron", "/my_neuron/", "/my_neuron/2/"])
def test_a_model_route_is_the_page_itself(client, path):
    response = client.get(path)
    assert response.status_code == 200
    assert response.content == client.get("/").content
    assert response.headers["cache-control"] == "no-cache"


def test_a_route_of_the_page_does_not_hide_a_missing_file_or_a_missing_api_route(client):
    assert client.get("/a/b/c/").status_code == 404  # no such page route
    assert client.get("/missing.css").status_code == 404
    assert client.get("/api/nothing", headers={"Authorization": "Bearer secret-token"}).status_code == 404
