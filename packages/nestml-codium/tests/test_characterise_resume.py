"""A long figure that was stopped goes on from its points instead of starting again."""

import sys

from characterise_support import EXAMPLE, Leaky
from nestml_codium.model.characterise.events import fresh, merge
from nestml_codium.model.characterise.experiments import Model
from nestml_codium.model.characterise.options import parse_options
from nestml_codium.model.characterise.runner import Characteriser
from nestml_codium.model.characterise.store import ResultStore
from nestml_codium.model.characterise.suite import characterise, characterise_events

QUICK = {"fi_points": 6, "fi_duration": 50.0, "sweep_points": 4, "sweep_duration": 100.0, "screen_points": 4}


class Counting:
    """A model that counts the neurons it makes: every run of an experiment makes one."""

    def __init__(self):
        self.made = 0

    def model(self):
        def make(step):
            self.made += 1
            return Leaky(step)

        return Model(make=make, name="leaky", units={"V_m": "mV"}, continuous=[("I_stim", "pA")])


def whole(model, raw, parts, resume=None):
    result = fresh()
    for event in characterise_events(model, parse_options({**QUICK, **raw}), parts, resume):
        merge(result, event)
    return result


def cut(result, part, keep):
    """What a figure had made when it was stopped: the first *keep* numbers, the others not made."""
    data = result[part][0] if part == "screen" else result[part]  # a screen is a list of panels
    if part == "fi":
        return {**data, "rates": [r if i < keep else None for i, r in enumerate(data["rates"])], "fine": None}
    if part == "sweep":
        return [{**run, "outputs": [o if i < keep else None for i, o in enumerate(run["outputs"])]} for run in data]
    return {**data, "values": data["values"][:keep], "results": data["results"][:keep]}


def test_a_curve_that_was_stopped_goes_on_from_its_points_and_ends_up_as_the_whole_one():
    counted = Counting()
    full = whole(counted.model(), {"fi_fine_before": 0, "fi_fine_after": 0}, ["fi"])
    runs_for_all = counted.made
    again = Counting()
    resumed = whole(again.model(), {"fi_fine_before": 0, "fi_fine_after": 0}, ["fi"], {"fi": cut(full, "fi", 4)})
    assert resumed["fi"] == full["fi"]
    assert again.made < runs_for_all  # the four rates it had were not made again
    assert runs_for_all - again.made >= 4


def test_a_sweep_that_was_stopped_goes_on_from_its_points():
    counted = Counting()
    full = whole(counted.model(), {}, ["sweep"])
    again = Counting()
    resumed = whole(again.model(), {}, ["sweep"], {"sweep": cut(full, "sweep", 3)})
    assert resumed["sweep"] == full["sweep"] and counted.made - again.made >= 3


def test_a_screen_that_was_stopped_goes_on_from_its_values_one_parameter_or_two():
    for raw in ({"screen_param": "tau_m"}, {"screen_param": "tau_m", "screen_param2": "V_th", "screen_points2": 3}):
        counted = Counting()
        full = whole(counted.model(), raw, ["screen"])
        again = Counting()
        partial = full["screen"][0]
        if "grid" in partial:
            partial = {
                **partial,
                "grid": [partial["grid"][0], partial["grid"][1][:2]],
                "values2": partial["values2"][:2],
            }
        else:
            partial = cut(full, "screen", 2)
        resumed = whole(again.model(), raw, ["screen"], {"screen": {"0": partial}})
        assert resumed["screen"] == full["screen"], raw
        assert again.made < counted.made, raw


def test_what_was_made_with_other_settings_is_not_taken():
    full = whole(Counting().model(), {}, ["fi"])
    other = Counting()
    resumed = whole(
        other.model(), {"fi_points": 7, "fi_fine_before": 0, "fi_fine_after": 0}, ["fi"], {"fi": full["fi"]}
    )
    assert len(resumed["fi"]["currents"]) == 7 and all(r is not None for r in resumed["fi"]["rates"])


def test_a_screen_with_a_figure_that_was_never_begun_is_made_whole():
    assert characterise(
        Counting().model(),
        parse_options(QUICK),
        ["screen"],
    )["screen"][0]["results"]


def test_a_run_that_is_stopped_in_the_curve_keeps_its_points_and_the_next_run_goes_on_from_them(tmp_path):
    runner = Characteriser(sys.executable, store=ResultStore(tmp_path))
    code = EXAMPLE.read_text(encoding="utf-8")
    options = {"fi_points": 5, "fi_duration": 100.0, "fi_fine_before": 0, "fi_fine_after": 0}
    stream = runner.stream(code, options, ["fi"])
    taken = 0
    for event in stream:
        taken += event["part"] == "fi_point"
        if taken == 3:
            break
    stream.close()
    kept = runner._resume(code, parse_options(options), ["fi"])  # what the worker is told the next time
    assert [r is not None for r in kept["fi"]["rates"]].count(True) >= 3
    assert runner.stored(code, options, ["fi"]) is None  # not a whole curve
    done = fresh()
    for event in runner.stream(code, options, ["fi"]):
        merge(done, event)
    reference = Characteriser(sys.executable).run(code, options, ["fi"])
    assert done["fi"]["rates"] == reference["fi"]["rates"] and None not in done["fi"]["rates"]
