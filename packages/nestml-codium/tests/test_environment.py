import sys
import types
from importlib.metadata import version

import pytest
from nestml_codium.wiring import build_parts
from nestml_codium.workbench import environment
from nestml_codium.workbench.environment import probe_nestml

TINY = "model m:\n    state:\n        x integer = 0\n"


def make_core(tmp_path):
    return build_parts(tmp_path / "ws", library_dir=tmp_path / "lib").core


def test_an_empty_setup_is_described(tmp_path):
    env = make_core(tmp_path).environment()
    assert env["nestml"]["ready"] is True and env["nestml"]["problem"] is None
    assert env["nestml"]["version"] == version("NESTML") and env["nestml"]["python"] == sys.executable
    assert env["workspace"] == {"dir": str(tmp_path / "ws"), "models": 0}
    assert env["library"] == {"dir": str(tmp_path / "lib"), "total": 0, "by_kind": {}}
    assert env["validator"]["running"] is False and env["validator"]["checks_since_start"] == 0
    assert env["limits"]["max_code_bytes"] == 1_000_000


def test_counts_follow_the_data(tmp_path):
    core = make_core(tmp_path)
    core.save("a", "x")
    core.save("a", "y")  # a second version of the same model
    core.save("b", "z")
    for kind, name in [("neurons", "n1"), ("neurons", "n2"), ("synapses", "s1")]:
        (tmp_path / "lib" / kind).mkdir(parents=True, exist_ok=True)
        (tmp_path / "lib" / kind / f"{name}.nestml").write_text(TINY)
    env = core.environment()
    assert env["workspace"]["models"] == 2  # models, not versions
    assert env["library"]["total"] == 3 and env["library"]["by_kind"] == {"neurons": 2, "synapses": 1}


def test_the_validator_state_is_reported(tmp_path):
    core = make_core(tmp_path)
    try:
        core.check(TINY)
        state = core.environment()["validator"]
        assert state["running"] is True and state["checks_since_start"] == 1 and state["cached_results"] == 1
    finally:
        core.close()


def test_an_interpreter_that_cannot_run_is_explained():
    result = probe_nestml("/definitely/not/a/python")
    assert result["ready"] is False and result["version"] is None and "cannot run" in result["problem"]


def test_an_interpreter_without_nestml_is_explained():
    # the interpreter underneath the venv does not see the venv's packages, so it has no NESTML
    base = getattr(sys, "_base_executable", None)
    # (compare the paths as given: the venv's python is a symlink to the base one, yet a different environment)
    if not base or base == sys.executable or probe_nestml(base)["ready"]:
        pytest.skip("not running in a venv whose base interpreter lacks NESTML")
    result = probe_nestml(base)
    assert result["ready"] is False and result["version"] is None and "pynestml" in result["problem"]


def test_the_probe_checks_that_the_validator_can_start_not_only_that_nestml_exists():
    from nestml_codium.workbench.environment import _PROBE

    assert "pynestml" in _PROBE and "nestml_codium" in _PROBE  # both must be importable in that interpreter


def test_another_interpreter_with_nestml_is_probed_in_a_subprocess(monkeypatch):
    # pretend we run elsewhere, so the (real) venv interpreter is treated as a different one
    monkeypatch.setattr(environment, "sys", types.SimpleNamespace(executable="/somewhere/else"))
    result = probe_nestml(sys.executable)
    assert result == {"version": version("NESTML"), "ready": True, "problem": None}
