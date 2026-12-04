"""The parameter screen is a list of panels: each has its own settings, is made on its own and is kept on its own."""

import sys

import pytest
from characterise_support import EXAMPLE, model
from nestml_codium.model.characterise.options import MAX_PANELS, SCREEN_KEYS, parse_options
from nestml_codium.model.characterise.runner import Characteriser
from nestml_codium.model.characterise.store import ResultStore
from nestml_codium.model.characterise.suite import characterise, characterise_events

QUICK = {"screen_points": 3, "screen_duration": 100.0, "fi_points": 3, "fi_duration": 50.0}


def test_without_a_list_the_screen_settings_are_the_one_panel_and_a_list_changes_them_panel_by_panel():
    assert parse_options({"screen_param": "tau_m"})["screens"] == [
        {**parse_options({})["screens"][0], "screen_param": "tau_m"}
    ]
    opts = parse_options({"screen_points": 5, "screens": [{"screen_param": "tau_m"}, {"screen_param": "V_th"}]})
    assert [p["screen_param"] for p in opts["screens"]] == ["tau_m", "V_th"]
    assert all(p["screen_points"] == 5 and set(p) == set(SCREEN_KEYS) for p in opts["screens"])  # the base fills in
    assert parse_options({"screens": [{"screen_measure": "onset", "screen_to": 2.0}]})["screens"][0]["screen_to"] == 2.0


def test_a_list_of_panels_is_checked():
    for bad in (
        [],
        "tau_m",
        [{"screen_param": "tau_m"}] * (MAX_PANELS + 1),
        ["tau_m"],
        [{"screen_nope": 1}],
        [{"fi_points": 3}],  # not a setting of a panel
        [{"screen_points": 1}],
        [{"screen_from": 2.0, "screen_to": 1.0}],
        [{"screen_measure": "speed"}],
    ):
        with pytest.raises(ValueError):
            parse_options({"screens": bad})


def test_each_panel_is_a_screen_of_its_own_in_the_order_it_was_given():
    opts = parse_options(
        {**QUICK, "screens": [{"screen_param": "tau_m"}, {"screen_param": "V_th", "screen_points": 4}]}
    )
    result = characterise(model(), opts, ["screen"])
    assert [p["param"] for p in result["screen"]] == ["tau_m", "V_th"]
    assert [len(p["values"]) for p in result["screen"]] == [3, 4]
    events = [e["data"]["index"] for e in characterise_events(model(), opts, ["screen"]) if e["part"] == "screen"]
    assert events == [0, 1]  # a panel comes as soon as it is made


def test_only_the_panels_asked_for_are_made():
    opts = parse_options({**QUICK, "screens": [{"screen_param": "tau_m"}, {"screen_param": "V_th"}]})
    made = [e["data"] for e in characterise_events(model(), opts, ["screen"], None, [1]) if e["part"] == "screen"]
    assert [m["index"] for m in made] == [1] and made[0]["panel"]["param"] == "V_th"


def test_a_panel_that_was_made_is_kept_on_its_own_so_that_adding_or_removing_one_makes_only_the_new_one(tmp_path):
    runner = Characteriser(sys.executable, store=ResultStore(tmp_path / "runs"), generated=tmp_path / "generated")
    code = EXAMPLE.read_text(encoding="utf-8")
    one = {**QUICK, "screens": [{"screen_param": "tau_m"}]}
    first = runner.run(code, one, ["screen"])
    assert [p["param"] for p in first["screen"]] == ["tau_m"]
    two = parse_options({**QUICK, "screens": [{"screen_param": "tau_m"}, {"screen_param": "V_th"}]})
    assert runner._missing_panels(code, two) == [1]  # the first is kept
    second = runner.run(code, two, ["screen"])
    assert [p["param"] for p in second["screen"]] == ["tau_m", "V_th"]
    assert second["screen"][0] == first["screen"][0]
    swapped = parse_options({**QUICK, "screens": [{"screen_param": "V_th"}, {"screen_param": "tau_m"}]})
    assert runner._missing_panels(code, swapped) == []  # kept by its settings, not by its place
    assert runner.stored(code, swapped, ["screen"])["screen"][0]["param"] == "V_th"
    removed = parse_options({**QUICK, "screens": [{"screen_param": "V_th"}]})
    assert runner.stored(code, removed, ["screen"])["screen"][0] == second["screen"][1]
    changed = parse_options({**QUICK, "screens": [{"screen_param": "tau_m", "screen_points": 4}]})
    assert runner._missing_panels(code, changed) == [0]  # another setting: another panel


def test_the_number_of_values_of_the_second_parameter_is_a_whole_number_whatever_is_typed():
    # a float here made the same setting two different keys of a kept panel (4 and 4.0)
    assert parse_options({"screen_points2": 4.0})["screen_points2"] == parse_options({})["screen_points2"]
    assert isinstance(parse_options({"screen_points2": 4.0})["screen_points2"], int)
