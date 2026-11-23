"""A pynestml worker that dies from a signal (numpy/scipy sometimes segfault) must not fail a check for good."""

import stat
import sys

import pytest
from nestml_codium.model.validate.checker import check_code
from nestml_codium.model.validate.generation import GenerationChecker

pytestmark = pytest.mark.skipif(sys.platform == "win32", reason="the fake interpreters are shell scripts")

GOOD = "model m:\n    state:\n        V_m mV = -70 mV\n    update:\n        V_m += 1 mV\n"
BROKEN = "model m:\n    state:\n        V_m mV = -70 mV\n    update:\n        V_m +=\n"


def wrapper(tmp_path, crashes: int):
    """An interpreter that segfaults on its first ``crashes`` starts (a negative number: always), then runs for real."""
    path = tmp_path / "python-that-crashes"
    counter = tmp_path / "starts"
    path.write_text(
        "#!/bin/sh\n"
        f'n=$(cat "{counter}" 2>/dev/null || echo 0)\n'
        f'echo $((n + 1)) > "{counter}"\n'
        f'if [ {crashes} -lt 0 ] || [ "$n" -lt {crashes} ]; then kill -SEGV $$; fi\n'
        f'exec "{sys.executable}" "$@"\n'
    )
    path.chmod(path.stat().st_mode | stat.S_IEXEC)
    return str(path), counter


def test_a_validator_killed_once_is_tried_again(tmp_path):
    python, counter = wrapper(tmp_path, crashes=1)
    assert check_code(GOOD, python) == []
    assert int(counter.read_text()) == 2


def test_a_validator_that_keeps_dying_reports_the_signal_not_a_log_line(tmp_path):
    python, counter = wrapper(tmp_path, crashes=-1)
    findings = check_code(GOOD, python)
    assert [(f.code, f.message) for f in findings] == [("NML_INTERNAL", "the validator was killed by signal 11")]
    assert int(counter.read_text()) == 2  # one retry, not a loop


def test_a_generator_killed_once_is_tried_again(tmp_path):
    python, counter = wrapper(tmp_path, crashes=1)
    report = GenerationChecker(python).check(BROKEN)
    assert report["verdict"] == "model_errors" and int(counter.read_text()) == 2


def test_a_generator_that_keeps_dying_is_internal_with_the_signal(tmp_path):
    python, counter = wrapper(tmp_path, crashes=-1)
    report = GenerationChecker(python).check(GOOD)
    assert report["verdict"] == "internal"
    assert report["findings"][0]["message"] == "the generator was killed by signal 11" and int(counter.read_text()) == 2
