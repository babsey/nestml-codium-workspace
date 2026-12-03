"""Which runs may go at once: a few, and never two of one model text."""

import threading
import time

from characterise_support import fake_python, posix_only
from nestml_codium.model.characterise.runner import Characteriser
from nestml_codium.model.characterise.slots import Slots


def never() -> bool:
    return False


def test_runs_of_different_texts_share_the_slots_and_the_next_one_waits_for_a_free_one():
    slots = Slots(workers=2)
    assert slots.acquire("a", never) and slots.acquire("b", never)
    assert slots.acquire("c", lambda: True) is False  # no slot is free, and it was cancelled while waiting
    slots.release("a")
    assert slots.acquire("c", never)
    slots.release("b")
    slots.release("c")
    assert slots.idle


def test_two_runs_of_one_text_take_turns_even_when_a_slot_is_free():
    slots = Slots(workers=2)
    assert slots.acquire("a", never)
    assert slots.acquire("a", lambda: True) is False
    assert not slots.idle
    slots.release("a")
    assert slots.acquire("a", never)
    slots.release("a")
    assert slots.idle


def test_a_run_that_gives_up_waiting_leaves_nothing_held_and_nothing_remembered():
    slots = Slots(workers=1)
    assert slots.acquire("a", never)
    for _ in range(3):
        assert slots.acquire("b", lambda: True) is False
    slots.release("a")
    assert slots._texts == {} and slots.idle
    assert slots.acquire("b", never)  # the text of the runs that gave up is not stuck
    slots.release("b")


def test_the_waiting_run_starts_when_the_other_ends():
    slots = Slots(workers=1)
    slots.acquire("a", never)
    got: list[bool] = []
    waiter = threading.Thread(target=lambda: got.append(slots.acquire("b", never)))
    waiter.start()
    time.sleep(0.4)
    assert got == []
    slots.release("a")
    waiter.join(3)
    assert got == [True]
    slots.release("b")


@posix_only
def test_two_models_run_at_once_with_two_workers_and_one_after_the_other_with_one(tmp_path):
    def started_together(workers: int) -> bool:
        runner = Characteriser(fake_python(tmp_path, "sleep 60"), timeout=100, workers=workers)
        first, second = runner.stream("model a:\n"), runner.stream("model b:\n")
        threads = []
        for stream in (first, second):
            thread = threading.Thread(target=lambda s=stream: list(s), daemon=True)
            thread.start()
            threads.append(thread)
        time.sleep(1.0)
        running = [s._state.get("proc") is not None for s in (first, second)]
        first.cancel()
        second.cancel()
        for thread in threads:
            thread.join(5)
        return all(running)

    assert started_together(2) is True
    assert started_together(1) is False
