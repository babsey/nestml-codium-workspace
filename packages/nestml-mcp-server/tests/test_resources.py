import asyncio
import json

import pytest
from mcp import Client
from mcp.shared.exceptions import MCPError
from nestml_mcp_server.server import create_server

TREE = {
    "truncated": False,
    "tree": [
        {"path": "models/neurons/iaf_psc_delta_neuron.nestml", "type": "blob"},
        {"path": "doc/models_library/iaf_psc_delta_neuron.rst", "type": "blob"},
        {"path": "doc/nestml_language.rst", "type": "blob"},
    ],
}
MODEL = "model m:\n    state:\n        V_m mV = -70 mV\n"
RST = "iaf_psc_delta\n=============\n\nA leaky neuron.\n"
LANGUAGE_RST = """The NESTML language
===================

Functions
---------

Predefined functions
~~~~~~~~~~~~~~~~~~~~

``exp(x)`` is the exponential.

Control structures
------------------

Loops are here.
"""


def fake_github(url, max_bytes):
    if "/git/trees/" in url:
        return json.dumps(TREE).encode()
    if url.endswith("nestml_language.rst"):
        return LANGUAGE_RST.encode()
    return (RST if url.endswith(".rst") else MODEL).encode()


@pytest.fixture
def server(tmp_path):
    return create_server(tmp_path / "ws", tmp_path / "lib", fake_github)


def run(server, action):
    async def go():
        async with Client(server) as client:
            return await action(client)

    return asyncio.run(go())


def read(server, uri):
    result = run(server, lambda c: c.read_resource(uri))
    return result.contents[0].text


def test_resources_are_listed(server):
    async def action(client):
        fixed = {str(r.uri) for r in (await client.list_resources()).resources}
        templates = {t.uri_template for t in (await client.list_resource_templates()).resource_templates}
        tools = {t.name for t in (await client.list_tools()).tools}
        return fixed, templates, tools

    fixed, templates, tools = run(server, action)
    assert {"nestml://docs/models", "nestml://library"} <= fixed
    assert {"nestml://docs/models/{name}", "nestml://library/{kind}/{name}"} <= templates
    assert "fetch_model_docs" in tools


def test_docs_and_models_are_readable_after_fetch(server, tmp_path):
    assert json.loads(read(server, "nestml://docs/models")) == []
    assert json.loads(read(server, "nestml://library")) == []
    run(server, lambda c: c.call_tool("fetch_model_docs", {"ref": "v9.0.1"}))
    run(server, lambda c: c.call_tool("fetch_model_library", {"ref": "v9.0.1"}))
    assert (tmp_path / "docs" / "models" / "iaf_psc_delta_neuron.md").is_file()
    assert [d["name"] for d in json.loads(read(server, "nestml://docs/models"))] == ["iaf_psc_delta_neuron"]
    assert "A leaky neuron." in read(server, "nestml://docs/models/iaf_psc_delta_neuron")
    assert [m["name"] for m in json.loads(read(server, "nestml://library"))] == ["iaf_psc_delta_neuron"]
    assert read(server, "nestml://library/neurons/iaf_psc_delta_neuron") == MODEL


def read_error(server, uri):
    async def action(client):
        try:
            await client.read_resource(uri)
        except MCPError as exc:  # caught inside the client block: outside it the SDK wraps it in an ExceptionGroup
            return str(exc)
        return None

    return run(server, action)


def test_missing_or_odd_names_are_errors(server):
    for uri in ("nestml://docs/models/nope", "nestml://library/neurons/nope", "nestml://docs/models/bad-name"):
        message = read_error(server, uri)
        assert message and ("run fetch" in message or "plain name" in message), uri
    bad = run(server, lambda c: c.call_tool("fetch_model_docs", {"ref": "../x"}))
    assert bad.is_error and "ref must be" in bad.content[0].text


def test_functions_and_language_resources(server):
    assert "run fetch" in read_error(server, "nestml://docs/functions")
    run(server, lambda c: c.call_tool("fetch_model_docs", {"ref": "v9.0.1"}))
    functions = read(server, "nestml://docs/functions")
    assert "exp(x)" in functions and "Loops are here." not in functions
    language = read(server, "nestml://docs/language")
    assert "exp(x)" in language and "Loops are here." in language


def test_the_language_spec_is_a_resource_whole_and_by_section(server):
    async def action(client):
        fixed = {str(r.uri) for r in (await client.list_resources()).resources}
        templates = {t.uri_template for t in (await client.list_resource_templates()).resource_templates}
        return fixed, templates

    fixed, templates = run(server, action)
    assert "nestml://spec" in fixed and "nestml://spec/{section}" in templates
    whole = json.loads(read(server, "nestml://spec"))
    assert whole["nestml_version"] and whole["functions"]["min"]["params"] == ["T0", "T0"]
    assert whole["lexicon"]["types"] == ["integer", "real", "string", "boolean", "void"]
    part = json.loads(read(server, "nestml://spec/functions"))
    assert set(part) == {"nestml_version", "functions"} and "pow" in part["functions"]
    assert set(json.loads(read(server, "nestml://spec/discrepancies"))["discrepancies"]) >= {"functions_not_in_docs"}


def test_an_unknown_spec_section_is_an_error_that_names_the_sections(server):
    message = read_error(server, "nestml://spec/nope")
    assert message and "section must be one of: lexicon, descriptions, functions" in message
