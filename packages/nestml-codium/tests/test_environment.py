import sys
import tomllib
import types
from importlib.metadata import version
from pathlib import Path

import pytest
from nestml_codium.wiring import build_parts
from nestml_codium.workbench import environment
from nestml_codium.workbench.environment import MIN_NESTML, check_supported, probe_nestml

TINY = "model m:\n    state:\n        x integer = 0\n"


def make_core(tmp_path):
    return build_parts(tmp_path / "ws", library_dir=tmp_path / "lib").core


def test_an_empty_setup_is_described(tmp_path):
    env = make_core(tmp_path).environment()
    assert env["nestml"]["ready"] is True and env["nestml"]["problem"] is None
    assert env["nestml"]["version"] == version("NESTML") and env["nestml"]["python"] == sys.executable
    assert env["nestml"]["supported"] is True and env["nestml"]["warning"] is None
    assert env["workspace"] == {"dir": str(tmp_path / "ws"), "models": 0}
    assert env["library"] == {"dir": str(tmp_path / "lib"), "total": 0, "by_kind": {}}
    assert env["validator"]["running"] is False and env["validator"]["checks_since_start"] == 0
    assert env["limits"]["max_code_bytes"] == 1_000_000
    assert env["generation"] == {"target": "python_standalone", "timeout_s": 180, "cached_reports": 0}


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
    expected = {"version": version("NESTML"), "ready": True, "problem": None, "supported": True, "warning": None}
    assert result == expected


@pytest.mark.parametrize(
    "found, supported",
    [
        ("9.0.0", True),
        ("9.0.1", True),
        ("9.1.0rc1", True),
        ("9.0.0.dev3", True),
        ("10.0.0", True),
        ("8.3.0", False),
        ("8.2.0", False),
        ("7.9", False),
    ],
)
def test_versions_below_the_floor_are_flagged(found, supported):
    ok, warning = check_supported(found)
    assert ok is supported
    assert (warning is None) == supported
    if not supported:
        assert found in warning and "9.0" in warning


def test_a_missing_or_unreadable_version_is_unknown_not_unsupported():
    assert check_supported(None) == (None, None)
    ok, warning = check_supported("banana")
    assert ok is None and "banana" in warning


def test_the_floor_matches_the_declared_dependency():
    pyproject = tomllib.loads((Path(__file__).parents[1] / "pyproject.toml").read_text())
    requirement = next(d for d in pyproject["project"]["dependencies"] if d.lower().startswith("nestml"))
    assert requirement.replace(" ", "") == "NESTML>=" + ".".join(map(str, MIN_NESTML))


def test_an_older_nestml_is_reported_without_claiming_the_validator_cannot_run(monkeypatch):
    real = environment.importlib.metadata.version
    monkeypatch.setattr(
        environment.importlib.metadata, "version", lambda name: "8.3.0" if name == "NESTML" else real(name)
    )
    result = probe_nestml(sys.executable)
    assert result["ready"] is True and result["problem"] is None and result["version"] == "8.3.0"
    assert result["supported"] is False and "8.3.0" in result["warning"]


def test_when_nothing_can_run_support_is_unknown():
    result = probe_nestml("/definitely/not/a/python")
    assert result["ready"] is False and result["supported"] is None and result["warning"] is None
