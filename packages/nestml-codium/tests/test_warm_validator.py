import threading
from pathlib import Path

import pytest
from nestml_codium.model.validate.checker import check_code
from nestml_codium.model.validate.warm import WarmValidator

GOOD = "model m:\n    state:\n        V_m mV = -70 mV\n    update:\n        V_m += 1 mV\n"
SYNTAX = GOOD.replace("V_m +=", "V_m +")
UNDEFINED = GOOD.replace("V_m += 1 mV", "V_m = zzz")
EXAMPLE = (Path(__file__).parents[3] / "examples" / "iaf_psc_delta.nestml").read_text(encoding="utf-8")


def as_dicts(findings):
    return [f.to_dict() for f in findings]


@pytest.fixture(scope="module")
def warm():
    """One shared worker (cache off, so every call really reaches it) keeps this file fast."""
    validator = WarmValidator(cache_size=0)
    yield validator
    validator.close()


def test_matches_a_fresh_process_exactly(warm):
    for code in (SYNTAX, UNDEFINED, EXAMPLE):
        assert as_dicts(warm.check(code)) == as_dicts(check_code(code))


def test_earlier_requests_do_not_leak_into_later_ones(warm):
    expected = {name: as_dicts(warm.check(code)) for name, code in [("good", GOOD), ("bad", SYNTAX)]}
    assert expected["good"] == [] and expected["bad"][0]["code"] == "NML_SYNTAX"
    for code, name in [(SYNTAX, "bad"), (GOOD, "good"), (UNDEFINED, "undef"), (GOOD, "good"), (SYNTAX, "bad")]:
        got = as_dicts(warm.check(code))
        assert got == expected.get(name, got), name  # repeats are identical whatever came before
        if name == "undef":
            assert any(f["code"] == "SYMBOL_NOT_RESOLVED" for f in got)


def test_concurrent_callers_are_serialised_and_each_get_their_own_answer(warm):
    inputs = {"good": GOOD, "syntax": SYNTAX, "undef": UNDEFINED, "example": EXAMPLE}
    results = {}

    def run(name):
        results[name] = as_dicts(warm.check(inputs[name]))

    threads = [threading.Thread(target=run, args=(n,)) for n in inputs]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert results["good"] == [] and results["example"] == []
    assert results["syntax"][0]["code"] == "NML_SYNTAX"
    assert any(f["code"] == "SYMBOL_NOT_RESOLVED" for f in results["undef"])


def test_repeated_code_is_answered_from_the_cache_without_asking_the_worker():
    validator = WarmValidator()
    try:
        first = validator.check(GOOD)
        asked = validator._holder.worker.requests
        assert validator.check(GOOD) == first and validator._holder.worker.requests == asked
        validator.check(SYNTAX)
        assert validator._holder.worker.requests == asked + 1
    finally:
        validator.close()


def test_a_timeout_reports_a_finding_and_the_next_check_recovers():
    validator = WarmValidator(cache_size=0)
    try:
        validator.check(GOOD)  # warm worker
        validator._timeout = 0.01  # a real check needs ~0.5 s
        timed_out = validator.check(GOOD)
        assert [f.code for f in timed_out] == ["NML_TIMEOUT"]
        assert validator._holder.worker is None  # the stuck worker was killed
        validator._timeout = 60
        assert validator.check(GOOD) == []  # a fresh worker answers normally
    finally:
        validator.close()


def test_a_crashed_worker_is_replaced_transparently():
    validator = WarmValidator(cache_size=0)
    try:
        assert validator.check(GOOD) == []
        old = validator._holder.worker
        old.proc.kill()
        old.proc.wait()
        assert as_dicts(validator.check(SYNTAX))[0]["code"] == "NML_SYNTAX"
        assert validator._holder.worker.proc.pid != old.proc.pid
    finally:
        validator.close()


def test_worker_is_recycled_after_max_requests():
    validator = WarmValidator(max_requests=2, cache_size=0)
    try:
        validator.check(GOOD)
        pid = validator._holder.worker.proc.pid
        validator.check(GOOD)  # second request reaches the limit: the worker is dropped afterwards
        assert validator._holder.worker is None
        validator.check(GOOD)
        assert validator._holder.worker.proc.pid != pid
    finally:
        validator.close()


def test_close_stops_the_worker_and_can_be_repeated():
    validator = WarmValidator()
    validator.check(GOOD)
    proc = validator._holder.worker.proc
    validator.close()
    validator.close()
    assert proc.poll() is not None


def test_failure_to_start_is_a_finding_not_an_exception():
    validator = WarmValidator(python="/definitely/not/a/python")
    for _ in range(2):  # and it keeps answering the same way
        findings = validator.check(GOOD)
        assert [f.code for f in findings] == ["NML_INTERNAL"] and "cannot start" in findings[0].message


@pytest.mark.parametrize("bad", [123, None, "x" * 1_000_001])
def test_bad_input_is_rejected_before_touching_the_worker(bad):
    validator = WarmValidator()
    with pytest.raises(ValueError):
        validator.check(bad)
    assert validator._holder.worker is None
