"""The time budget of a long figure: it stops with the points it has, says so, and the figures after it are made."""

import pytest
from characterise_support import model
from nestml_codium.model.characterise import suite as suite_module
from nestml_codium.model.characterise.budget import Budget, limit_event
from nestml_codium.model.characterise.events import fresh, merge, part_done
from nestml_codium.model.characterise.options import PART_KEYS, parse_options
from nestml_codium.model.characterise.suite import characterise, characterise_events

QUICK = {"fi_points": 6, "fi_duration": 50.0, "sweep_points": 5, "sweep_duration": 100.0, "screen_points": 5}


class Clock:
    """A clock that moves a second every time it is looked at: a budget of 3 s lets about 3 points through."""

    def __init__(self):
        self.now = 0.0

    def __call__(self):
        self.now += 1.0
        return self.now


def test_a_budget_is_over_when_its_time_is_used_and_starts_again_with_start():
    clock = Clock()
    budget = Budget(3.0, clock)
    assert not budget.over() and not budget.over() and budget.over()
    budget.start()
    assert not budget.over()


def test_the_budget_is_a_setting_that_is_checked_and_that_no_part_is_kept_by():
    assert parse_options({})["part_budget"] == 30.0
    assert parse_options({"part_budget": 5})["part_budget"] == 5.0
    for bad in (1, 1000, "long"):
        with pytest.raises(ValueError):
            parse_options({"part_budget": bad})
    assert all("part_budget" not in keys for keys in PART_KEYS.values())


def test_the_limit_of_a_run_is_a_setting_that_is_checked_and_that_no_part_is_kept_by():
    assert parse_options({})["run_budget"] == 150.0
    assert parse_options({"run_budget": 600})["run_budget"] == 600.0
    for bad in (5, 5000, "long"):
        with pytest.raises(ValueError):
            parse_options({"run_budget": bad})
    assert all("run_budget" not in keys for keys in PART_KEYS.values())


def test_a_run_takes_its_limit_from_the_setting_unless_the_runner_has_a_fixed_one():
    from nestml_codium.model.characterise.runner import TIMEOUT_S, Characteriser

    runner = Characteriser()
    assert runner._limit(parse_options({"run_budget": 400})) == 400.0
    assert runner._limit(parse_options({})) == TIMEOUT_S  # the default of the setting is the old fixed limit
    assert runner._limit(None) == TIMEOUT_S
    assert Characteriser(timeout=0.5)._limit(parse_options({"run_budget": 400})) == 0.5


def _with_clock(monkeypatch):
    monkeypatch.setattr(suite_module, "Budget", lambda limit: Budget(limit, Clock()))


def test_a_curve_that_runs_out_of_time_ends_with_its_points_and_a_limit_event_and_the_next_figure_is_made(monkeypatch):
    _with_clock(monkeypatch)
    events = list(characterise_events(model(), parse_options({**QUICK, "part_budget": 5.0}), ["fi", "screen"]))
    parts = [e["part"] for e in events]
    limit = next(e["data"] for e in events if e["part"] == "limit" and e["data"]["part"] == "fi")
    assert 1 <= limit["done"] < limit["of"] and limit["of"] >= 6
    assert parts.count("fi_point") == limit["done"]
    assert parts[-1] == "screen"  # the figure after it was still made
    result = fresh()
    for event in events:
        merge(result, event)
    assert result["limits"]["fi"]["done"] == limit["done"]
    assert not part_done(result, "fi", set(parts))  # so it is not kept: a later run makes it again


def test_the_sweep_is_stopped_the_same_way(monkeypatch):
    _with_clock(monkeypatch)
    events = list(
        characterise_events(model(), parse_options({**QUICK, "sweep_points": 11, "part_budget": 5.0}), ["sweep"])
    )
    limits = [e["data"] for e in events if e["part"] == "limit"]
    assert len(limits) == 1 and limits[0]["part"] == "sweep" and limits[0]["done"] < limits[0]["of"]


def test_a_screen_that_runs_out_of_time_keeps_the_values_it_made_and_is_not_whole(monkeypatch):
    _with_clock(monkeypatch)
    result = characterise(model(), parse_options({**QUICK, "part_budget": 5.0}), ["screen"])
    screen = result["screen"][0]
    assert screen["incomplete"]["done"] < screen["incomplete"]["of"] == 5
    assert (
        len(screen["values"]) == len(screen["results"]) == screen["incomplete"]["done"]
    )  # only what was made is drawn
    assert not part_done(result, "screen", {"screen"})


def test_a_figure_that_finishes_in_time_says_nothing_and_a_figure_that_is_complete_is_whole():
    result = characterise(model(), parse_options(QUICK), ["fi", "screen"])
    assert result["limits"] == {} and "incomplete" not in result["screen"][0]
    assert part_done(result, "screen", {"screen"})


def test_a_curve_is_cut_after_a_point_and_never_after_the_last_one(monkeypatch):
    opts = parse_options({**QUICK, "fi_points": 2, "fi_fine_before": 0, "fi_fine_after": 0, "part_budget": 5.0})
    # a clock that is far ahead at every look: the budget is over after the first point, so the curve is cut there
    fast = Clock()
    fast.now = 0.0
    monkeypatch.setattr(suite_module, "Budget", lambda limit: Budget(limit, lambda: fast.__call__() * 10))
    events = list(characterise_events(model(), opts, ["fi"]))
    limits = [e["data"] for e in events if e["part"] == "limit"]
    assert len(limits) == 1 and (limits[0]["done"], limits[0]["of"]) == (1, 2)
    # a budget that is never over: the whole curve and no limit
    monkeypatch.setattr(suite_module, "Budget", lambda limit: Budget(limit, lambda: 0.0))
    events = list(characterise_events(model(), opts, ["fi"]))
    assert not [e for e in events if e["part"] == "limit"] and [e["part"] for e in events].count("fi_point") == 2
    assert limit_event("fi", Budget(1.0, Clock()), 1, 2)["data"]["of"] == 2
