import pytest
from nestml_codium.core.workspace import ConflictError, Workspace


def test_save_creates_new_versions_and_never_overwrites(tmp_path):
    ws = Workspace(tmp_path)
    assert ws.save("iaf", "model a:\n").version == 1
    assert ws.save("iaf", "model b:\n").version == 2
    assert ws.versions("iaf") == [1, 2]
    assert ws.read("iaf", 1)[1] == "model a:\n"
    assert ws.read("iaf")[0] == 2


def test_stale_base_is_refused_with_diff(tmp_path):
    ws = Workspace(tmp_path)
    ws.save("iaf", "model a:\n")
    ws.save("iaf", "model b:\n")
    with pytest.raises(ConflictError) as err:
        ws.save("iaf", "model c:\n", base_version=1)
    assert "model b" in err.value.diff


@pytest.mark.parametrize("bad", ["", "../x", "a/b", "1abc", "a b", "x" * 65])
def test_invalid_ids_rejected(tmp_path, bad):
    with pytest.raises(ValueError):
        Workspace(tmp_path).save(bad, "model a:\n")


def test_oversized_code_rejected(tmp_path):
    with pytest.raises(ValueError):
        Workspace(tmp_path).save("iaf", "x" * 1_000_001)


def test_unknown_model_and_version(tmp_path):
    ws = Workspace(tmp_path)
    with pytest.raises(ValueError):
        ws.read("nope")
    ws.save("iaf", "model a:\n")
    with pytest.raises(ValueError):
        ws.read("iaf", 9)


def test_list_models(tmp_path):
    ws = Workspace(tmp_path)
    ws.save("b", "x")
    ws.save("a", "x")
    ws.save("a", "y")
    assert ws.list_models() == [{"id": "a", "latest": 2}, {"id": "b", "latest": 1}]
