import asyncio
import json

import pytest
from mcp import Client
from nestml_mcp_server.server import create_server

GOOD = "model m:\n    state:\n        V_m mV = -70 mV\n    update:\n        V_m += 1 mV\n"


@pytest.fixture
def server(tmp_path):
    return create_server(tmp_path)


def call(server, name, **arguments):
    async def go():
        async with Client(server) as client:
            return await client.call_tool(name, arguments)

    return asyncio.run(go())


def data(result):
    return json.loads(result.content[0].text)


def test_tools_prompts_and_resources_are_listed(server):
    async def go():
        async with Client(server) as client:
            tools = {t.name for t in (await client.list_tools()).tools}
            prompts = {p.name for p in (await client.list_prompts()).prompts}
            return tools, prompts

    tools, prompts = asyncio.run(go())
    assert {"list_models", "get_model", "save_model", "check_code", "validate_model", "edit_model"} <= tools
    assert {"write_neuron", "debug_model"} == prompts


def test_check_code_reports_line_and_column(server):
    ok = data(call(server, "check_code", code=GOOD))
    bad = data(call(server, "check_code", code=GOOD.replace("V_m +=", "V_m +")))
    assert ok == {"ok": True, "findings": []}
    assert bad["ok"] is False and bad["findings"][0]["line"] == 5


def test_save_get_validate_roundtrip(server):
    assert data(call(server, "save_model", model_id="iaf", code=GOOD)) == {"id": "iaf", "version": 1}
    assert data(call(server, "get_model", model_id="iaf"))["code"] == GOOD
    assert data(call(server, "validate_model", model_id="iaf"))["ok"] is True
    assert data(call(server, "get_model", model_id="iaf"))["validated"] is True


def test_expected_failures_are_readable_tool_errors(server):
    unknown = call(server, "get_model", model_id="nope")
    assert unknown.is_error and "unknown model: nope" in unknown.content[0].text
    bad_id = call(server, "save_model", model_id="../x", code=GOOD)
    assert bad_id.is_error and "model id must match" in bad_id.content[0].text


def test_stale_base_version_returns_diff(server):
    call(server, "save_model", model_id="iaf", code="a\n")
    call(server, "save_model", model_id="iaf", code="b\n")
    stale = call(server, "save_model", model_id="iaf", code="c\n", base_version=1)
    text = stale.content[0].text
    assert stale.is_error and "stale" in text and "-b" in text and "+c" in text


def test_edit_model_returns_loopback_link_with_token(server):
    call(server, "save_model", model_id="iaf", code=GOOD)
    result = data(call(server, "edit_model", model_id="iaf"))
    assert result["shown"] == "link"
    assert result["url"].startswith("http://127.0.0.1:") and "?t=" in result["url"] and "model=iaf" in result["url"]
    assert call(server, "edit_model", model_id="nope").is_error


def test_search_syntax(server):
    result = call(server, "search_syntax", query="equ")  # list results: one content block per item
    labels = [json.loads(block.text)["label"] for block in result.content]
    assert "equations" in labels


def test_the_environment_tool_describes_the_setup(tmp_path):
    server = create_server(tmp_path / "ws", tmp_path / "lib")  # explicit folders: never the user's real ones
    env = data(call(server, "get_nestml_environment"))
    assert env["nestml"]["ready"] is True and env["nestml"]["version"]
    assert env["nestml"]["supported"] is True and env["nestml"]["warning"] is None
    assert env["workspace"] == {"dir": str(tmp_path / "ws"), "models": 0}
    assert env["library"]["total"] == 0 and env["editor"] == {"running": False}
    call(server, "save_model", model_id="iaf", code=GOOD)
    assert data(call(server, "get_nestml_environment"))["workspace"]["models"] == 1
    call(server, "edit_model", model_id="iaf")
    assert data(call(server, "get_nestml_environment"))["editor"] == {"running": True}


def test_the_instructions_say_to_start_with_the_environment_tool():
    from nestml_mcp_server.server import INSTRUCTIONS

    assert INSTRUCTIONS.index("get_nestml_environment") < INSTRUCTIONS.index("check_code")
