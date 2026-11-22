import asyncio
import json

import pytest
from mcp import Client
from nestml_mcp_server.server import create_server

TREE = {
    "truncated": False,
    "tree": [
        {"path": "models/neurons/iaf_psc_delta_neuron.nestml", "type": "blob"},
        {"path": "models/synapses/stdp_synapse.nestml", "type": "blob"},
    ],
}
GOOD = "model m:\n    state:\n        V_m mV = -70 mV\n"


class FakeGitHub:
    def __init__(self):
        self.urls = []

    def __call__(self, url, max_bytes):
        self.urls.append(url)
        if "/git/trees/" in url:
            return json.dumps(TREE).encode()
        return GOOD.encode()


@pytest.fixture
def fake():
    return FakeGitHub()


@pytest.fixture
def server(tmp_path, fake):
    return create_server(tmp_path / "ws", tmp_path / "lib", fake)


def call(server, tool, **arguments):  # "tool", not "name": some tools take a `name` argument
    async def go():
        async with Client(server) as client:
            return await client.call_tool(tool, arguments)

    return asyncio.run(go())


def data(result):
    return json.loads(result.content[0].text)


def test_library_tools_are_listed(server):
    async def go():
        async with Client(server) as client:
            return {t.name for t in (await client.list_tools()).tools}

    expected = {"fetch_model_library", "list_library_models", "get_library_model", "import_library_model"}
    assert expected <= asyncio.run(go())


def test_fetch_then_browse_then_import(server, tmp_path):
    assert call(server, "list_library_models").content == []  # nothing fetched yet
    report = data(call(server, "fetch_model_library", ref="v9.0.1"))
    assert report["saved"] == ["neurons/iaf_psc_delta_neuron", "synapses/stdp_synapse"]
    assert (tmp_path / "lib" / "neurons" / "iaf_psc_delta_neuron.nestml").read_text() == GOOD
    listed = [json.loads(b.text)["name"] for b in call(server, "list_library_models", kind="neurons").content]
    assert listed == ["iaf_psc_delta_neuron"]
    assert data(call(server, "get_library_model", kind="neurons", name="iaf_psc_delta_neuron"))["code"] == GOOD
    assert data(call(server, "import_library_model", kind="neurons", name="iaf_psc_delta_neuron")) == {
        "id": "iaf_psc_delta_neuron",
        "version": 1,
    }
    again = data(call(server, "import_library_model", kind="neurons", name="iaf_psc_delta_neuron", model_id="mine"))
    assert again == {"id": "mine", "version": 1}
    assert data(call(server, "get_model", model_id="mine"))["code"] == GOOD


def test_kinds_filter(server):
    report = data(call(server, "fetch_model_library", ref="v9.0.1", kinds=["synapses"]))
    assert report["saved"] == ["synapses/stdp_synapse"]


def test_bad_input_is_a_readable_tool_error(server, fake):
    bad_ref = call(server, "fetch_model_library", ref="../etc")
    assert bad_ref.is_error and "ref must be" in bad_ref.content[0].text and fake.urls == []
    missing = call(server, "get_library_model", kind="neurons", name="nope")
    assert missing.is_error and "run fetch first" in missing.content[0].text
    assert call(server, "get_library_model", kind="..", name="x").is_error
    assert call(server, "import_library_model", kind="neurons", name="nope").is_error
