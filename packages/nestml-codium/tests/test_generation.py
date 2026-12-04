import os
import sys
import threading
import time

import pytest
from nestml_codium.model.validate.checker import check_code
from nestml_codium.model.validate.generate_worker import classify
from nestml_codium.model.validate.generation import GenerationChecker

FINE = "model fine:\n    state:\n        V_m mV = -70 mV\n    parameters:\n        tau_m ms = 10 ms\n"
FINE += "    equations:\n        V_m' = -V_m / tau_m\n    update:\n        integrate_odes()\n"
UNIT_ERROR = FINE.replace("V_m' = -V_m / tau_m", "V_m' = -V_m")  # mV instead of mV / ms: parses fine, cannot generate
FREE_UNIT = (
    "model free_unit:\n    state:\n        V_m mV = -70 mV\n    input:\n        spikes <- spike\n"
    "    onReceive(spikes):\n        V_m += spikes * 1 mV / (1 / s)\n"
)
# valid and checked clean, but the Python target cannot handle synapses of this kind (a limitation of the target)
STATIC_SYNAPSE = (
    "model my_static_synapse:\n    parameters:\n        w real = 2.0\n    input:\n        pre_spikes <- spike\n"
    "    output:\n        spike\n    onReceive(pre_spikes):\n        emit_spike(w)\n"
)
GENERATED = '{"generation": {"target": "python_standalone", "verdict": "generated", "findings": [], "detail": null}}'
INCONCLUSIVE = (
    '{"generation": {"target": "python_standalone", "verdict": "inconclusive", "findings": [], "detail": "x"}}'
)

posix_only = pytest.mark.skipif(sys.platform == "win32", reason="the fake interpreters are shell scripts")


def fake_python(tmp_path, body):
    """An 'interpreter' that is a shell script: stands in for the real worker to test timeouts and crashes."""
    path = tmp_path / "fake-python"
    path.write_text(f"#!/bin/sh\n{body}\n")
    path.chmod(0o755)
    return str(path)


# -- the verdict rule (pure) -------------------------------------------------------------------------


def test_classify_a_produced_model_as_generated():
    assert classify(True, [], None) == "generated"
    assert classify(True, [{"severity": "warning"}], None) == "generated"  # warnings do not matter


def test_classify_a_logged_error_as_a_problem_with_the_model():
    assert classify(False, [{"severity": "error"}], None) == "model_errors"
    assert classify(False, [{"severity": "error"}], "AssertionError: x") == "model_errors"
    assert classify(True, [{"severity": "error"}], "boom") == "model_errors"


def test_classify_a_crash_without_a_logged_error_as_inconclusive_not_as_a_model_error():
    assert classify(False, [], "UndefinedError: 'types_printer' is undefined") == "inconclusive"
    assert classify(False, [{"severity": "warning"}], None) == "inconclusive"
    assert classify(True, [], "SystemExit: 1") == "inconclusive"  # produced something yet the generator failed


# -- with real NESTML --------------------------------------------------------------------------------


def test_a_model_that_generates_is_reported_with_timing_and_then_served_from_the_cache():
    checker = GenerationChecker()
    first = checker.check(FINE)
    assert first["verdict"] == "generated" and first["target"] == "python_standalone"
    assert not any(f["severity"] == "error" for f in first["findings"])
    assert first["cached"] is False and first["duration_s"] > 0
    started = time.monotonic()
    second = checker.check(FINE)
    assert second["cached"] is True and second["verdict"] == "generated"
    assert time.monotonic() - started < 0.5 and checker.cached_reports() == 1


def test_the_python_code_of_the_model_comes_with_the_same_generation_and_a_check_leaves_it_out():
    checker = GenerationChecker()
    report = checker.check(FINE)
    assert "files" not in report and report["verdict"] == "generated"  # a check says only what NESTML made of it
    started = time.monotonic()
    shown = checker.python(FINE)
    assert time.monotonic() - started < 0.5 and shown["cached"] is True  # the check's generation is reused
    assert [f["name"] for f in shown["files"]] == ["fine.py"]
    code = shown["files"][0]["code"]
    assert "class Neuron_fine" in code and "def recompute_internal_variables" in code
    assert "files" not in checker.check(FINE)  # still without the code


def test_a_model_nestml_cannot_generate_has_no_python_to_show():
    checker = GenerationChecker()
    for code in (UNIT_ERROR, FREE_UNIT):
        shown = checker.python(code)
        assert shown["verdict"] in ("model_errors", "inconclusive") and shown["files"] == []


def test_a_unit_error_in_an_ode_is_found_with_its_position_although_the_validator_calls_it_clean():
    assert check_code(UNIT_ERROR) == []  # the reason this check exists
    report = GenerationChecker().check(UNIT_ERROR)
    assert report["verdict"] == "model_errors"
    errors = [f for f in report["findings"] if f["severity"] == "error"]
    assert len(errors) == 1 and "inconsistent units" in errors[0]["message"]
    assert (errors[0]["line"], errors[0]["column"]) == (7, 8)


def test_an_expression_nestml_cannot_generate_is_reported_with_the_reason():
    report = GenerationChecker().check(FREE_UNIT)
    assert report["verdict"] == "model_errors"
    assert any("free-standing physical units" in f["message"] for f in report["findings"] if f["severity"] == "error")


def test_a_crash_of_the_python_target_is_never_called_a_model_error():
    # This synapse is fine for NEST but crashes the Python target (NESTML 9.0.x): inconclusive. A later NESTML may
    # simply generate it; what must hold either way is that no model error is invented.
    report = GenerationChecker().check(STATIC_SYNAPSE)
    assert report["verdict"] in {"inconclusive", "generated"}
    assert not any(f["severity"] == "error" for f in report["findings"])
    if report["verdict"] == "inconclusive":
        assert report["detail"]


def test_a_syntax_error_is_a_model_error_at_its_line():
    broken = FINE.replace("-V_m / tau_m", "-V_m /")  # the parser notices at the end of the line: line 8, column 4
    report = GenerationChecker().check(broken)
    assert report["verdict"] == "model_errors"
    found = [(f["line"], f["column"]) for f in report["findings"] if f["severity"] == "error"]
    assert found == [(8, 4)]
    assert [(f.line, f.column) for f in check_code(broken)] == found  # the validator reports the same position


def test_bad_input_is_rejected_before_any_process_starts():
    checker = GenerationChecker(python="/definitely/not/a/python")
    for bad in (123, None, "x" * 1_000_001):
        with pytest.raises(ValueError):
            checker.check(bad)


# -- the check itself failing: reported, never cached, never raised ----------------------------------


def test_an_interpreter_that_cannot_start_is_reported_as_an_internal_problem():
    report = GenerationChecker(python="/definitely/not/a/python").check(FINE)
    assert report["verdict"] == "internal" and "cannot start" in report["detail"]
    assert report["findings"][0]["code"] == "NML_INTERNAL"


@posix_only
def test_a_crashing_worker_reports_its_last_error_line(tmp_path):
    crash = fake_python(tmp_path, "cat >/dev/null; echo 'first' >&2; echo boom >&2; exit 3")
    report = GenerationChecker(python=crash).check(FINE)
    assert report["verdict"] == "internal" and report["detail"] == "boom"


@posix_only
def test_garbled_output_is_reported_as_internal(tmp_path):
    report = GenerationChecker(python=fake_python(tmp_path, "cat >/dev/null; echo not-json")).check(FINE)
    assert report["verdict"] == "internal" and "invalid output" in report["detail"]


@posix_only
def test_a_worker_that_hangs_is_killed_with_everything_it_started(tmp_path):
    pid_file = tmp_path / "sleeper.pid"
    hang = fake_python(tmp_path, f"cat >/dev/null; sleep 60 & echo $! > {pid_file}; wait")
    started = time.monotonic()
    report = GenerationChecker(python=hang, timeout=1).check(FINE)
    assert report["verdict"] == "timeout" and "within 1 s" in report["detail"]
    assert report["findings"][0]["code"] == "NML_TIMEOUT" and time.monotonic() - started < 10
    sleeper = int(pid_file.read_text())
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        try:
            os.kill(sleeper, 0)
        except ProcessLookupError:
            break  # gone: the process group was killed, not only the shell
        time.sleep(0.1)
    else:
        pytest.fail("the child process the worker started is still running")


@posix_only
def test_only_verdicts_about_the_model_are_cached(tmp_path):
    calls = tmp_path / "calls"
    fine = GenerationChecker(
        python=fake_python(tmp_path, f"echo run >> {calls}; cat >/dev/null; echo '{INCONCLUSIVE}'")
    )
    assert fine.check(FINE)["cached"] is False and fine.check(FINE)["cached"] is True
    assert calls.read_text().count("run") == 1  # the second answer did not start a process

    failing = GenerationChecker(python=fake_python(tmp_path, f"echo run >> {calls}; cat >/dev/null; exit 1"))
    failing.check(UNIT_ERROR)
    failing.check(UNIT_ERROR)
    assert calls.read_text().count("run") == 3  # a failed run is tried again, not remembered
    assert failing.cached_reports() == 0


@posix_only
def test_two_callers_with_the_same_model_start_one_process(tmp_path):
    calls = tmp_path / "calls"
    slow = fake_python(tmp_path, f"echo run >> {calls}; cat >/dev/null; sleep 1; echo '{GENERATED}'")
    checker = GenerationChecker(python=slow)
    results = []
    threads = [threading.Thread(target=lambda: results.append(checker.check(FINE))) for _ in range(3)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert calls.read_text().count("run") == 1
    assert sorted(r["cached"] for r in results) == [False, True, True]
