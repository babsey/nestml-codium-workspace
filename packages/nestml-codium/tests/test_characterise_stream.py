"""The stream of a run, and stopping it."""

import sys

import pytest
from characterise_support import EXAMPLE, VERSION, fake_python, posix_only
from nestml_codium.model.characterise.events import fresh, merge
from nestml_codium.model.characterise.runner import Characteriser
from nestml_codium.model.characterise.store import ResultStore


@pytest.fixture(scope="module")
def streamed():
    runner = Characteriser(sys.executable)
    code = EXAMPLE.read_text(encoding="utf-8")
    options = {"fi_points": 3, "fi_duration": 100.0, "sweep_points": 3, "sweep_duration": 100.0}
    return runner, code, options, list(runner.stream(code, options))


def test_the_real_worker_tells_what_it_is_doing_and_sends_the_quick_figures_before_the_f_i_curve(streamed):
    _, _, _, events = streamed
    parts = [e["part"] for e in events]
    assert parts[:5] == ["stage", "stage", "verdict", "meta", "notes"] and [e["data"] for e in events[:2]] == [
        "generating",
        "simulating",
    ]
    assert parts.index("psp") < parts.index("train") < parts.index("sweep_plan") < parts.index("pulse")
    assert parts.index("sweep_point") < parts.index("pulse") < parts.index("fi_plan") < parts.index("fi_point")
    assert parts[-1] == "meta"
    assert events[-1]["data"]["cached"] is False


def test_a_finished_stream_is_kept_part_by_part_and_the_next_one_is_served_without_a_worker(streamed):
    runner, code, options, events = streamed
    runner._python = "/nonexistent/python"  # nothing can be run: only what was kept can answer
    try:
        again = list(runner.stream(code, options))
    finally:
        runner._python = sys.executable
    parts = [e["part"] for e in again]
    assert "stage" not in parts and parts[:3] == ["verdict", "meta", "notes"]
    assert parts[-1] == "meta" and again[-1]["data"]["cached"] is True
    before, after = fresh(), fresh()
    for event in events:
        merge(before, event)
    for event in again:
        merge(after, event)
    for part in ("psp", "train", "sweep", "pulse", "fi", "notes", "variables", "primary"):
        assert after[part] == before[part], part


def test_closing_the_stream_stops_the_worker_and_keeps_nothing(tmp_path):
    runner = Characteriser(sys.executable, store=ResultStore(tmp_path))
    code = EXAMPLE.read_text(encoding="utf-8")
    options = {
        "fi_points": 41,
        "fi_duration": 2000.0,
        "sweep_points": 3,
        "sweep_duration": 100.0,
        "fi_fine_before": 0,
        "fi_fine_after": 0,
    }
    stream = runner.stream(code, options)
    for event in stream:
        if event["part"] == "fi_point":
            break  # the first point of a long curve is in: nobody wants the rest
    stream.close()
    assert runner._run_lock.acquire(blocking=False), "the run must be over (the lock free) once the stream is closed"
    runner._run_lock.release()
    # what was finished is kept (the facts, the quick figures); the curve that was not is not: no whole result
    assert runner.stored(code, options) is None
    kept = ResultStore(tmp_path).count()
    assert kept >= 4 and kept < 7  # meta, psp, train, sweep and pulse are kept: not the f-I curve and not a verdict


@posix_only
def test_a_worker_that_takes_too_long_is_stopped_and_the_stream_says_so(tmp_path):
    runner = Characteriser(fake_python(tmp_path, "sleep 30"), timeout=0.5)
    events = list(runner.stream("model m:\n"))
    assert [e["data"]["verdict"] for e in events if e["part"] == "verdict"] == ["timeout"]
    assert runner.run("model m:\n")["verdict"] == "timeout"


@posix_only
def test_a_worker_that_dies_says_why_after_the_parts_it_sent(tmp_path):
    body = 'echo \'{"part":"stage","data":"generating"}\'; echo "boom" >&2; exit 3'
    events = list(Characteriser(fake_python(tmp_path, body)).stream("model m:\n"))
    assert events[0] == {"part": "stage", "data": "generating"}
    assert events[1]["data"] == {"verdict": "internal", "detail": "boom", "findings": []}
    assert events[1]["part"] == "verdict"


@posix_only
def test_lines_that_are_not_events_are_ignored(tmp_path):
    body = 'echo "some log"; echo \'{"part":"notes","data":["a"]}\''
    result = Characteriser(fake_python(tmp_path, body)).run("model m:\n")
    assert result["notes"] == ["a"]


# -- cancelling a run: the worker is killed, wherever the stream is waiting ----------------------------------


def _drain_in_thread(stream):
    import threading

    seen = []
    thread = threading.Thread(target=lambda: seen.extend(stream), daemon=True)
    thread.start()
    return thread, seen


@posix_only
def test_cancelling_a_run_from_another_thread_kills_the_worker_and_ends_the_stream_at_once(tmp_path):
    import time

    runner = Characteriser(
        fake_python(tmp_path, 'echo \'{"part":"stage","data":"generating"}\'; sleep 60'), timeout=100
    )
    stream = runner.stream("model m:\n")
    thread, seen = _drain_in_thread(stream)  # blocked on the worker's output, as a server thread would be
    deadline = time.monotonic() + 5
    while not seen and time.monotonic() < deadline:
        time.sleep(0.02)
    assert seen == [{"part": "stage", "data": "generating"}]
    began = time.monotonic()
    stream.cancel()
    thread.join(5)
    assert not thread.is_alive() and time.monotonic() - began < 3  # not the 60 s of the worker
    assert runner._run_lock.acquire(blocking=False)  # the next run is not kept waiting
    runner._run_lock.release()
    assert runner.stored("model m:\n") is None  # a run that did not finish is not kept


@posix_only
def test_a_run_that_waits_behind_another_can_be_cancelled_while_it_waits(tmp_path):
    import time

    runner = Characteriser(fake_python(tmp_path, "sleep 60"), timeout=100)
    first = runner.stream("model a:\n")
    thread_a, _ = _drain_in_thread(first)
    time.sleep(0.5)  # the first holds the lock
    second = runner.stream("model b:\n")
    thread_b, seen_b = _drain_in_thread(second)
    time.sleep(0.5)
    began = time.monotonic()
    second.cancel()
    thread_b.join(5)
    assert not thread_b.is_alive() and time.monotonic() - began < 3 and seen_b == []  # it never started
    assert thread_a.is_alive()  # the first one runs on
    first.cancel()
    thread_a.join(5)
    assert not thread_a.is_alive()


def test_a_run_that_is_cancelled_before_it_starts_starts_nothing(tmp_path):
    runner = Characteriser("/nonexistent/python", nestml=VERSION, store=ResultStore(tmp_path))
    stream = runner.stream("model m:\n")
    stream.cancel()
    assert list(stream) == []


# -- the rate sweep: output rate against input rate ---------------------------------------------------------
