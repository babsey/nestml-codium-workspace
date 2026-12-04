"""The parameter screen: one parameter is changed over a range and a measure is made for each value."""

import pytest
from characterise_support import Leaky, model
from nestml_codium.model.characterise.events import events_of, fresh, merge, part_done
from nestml_codium.model.characterise.experiments import Model
from nestml_codium.model.characterise.options import PART_KEYS, PARTS, parse_options, part_options
from nestml_codium.model.characterise.screen import changed, choose_parameter, values_for
from nestml_codium.model.characterise.suite import characterise, characterise_events

QUICK = {"screen_points": 5, "screen_duration": 100.0, "fi_points": 3, "fi_duration": 50.0}


def screen(raw=None, m=None):
    return characterise(m or model(), parse_options({**QUICK, **(raw or {})}), ["screen"])["screen"][0]


def test_the_rate_at_a_constant_current_changes_with_the_parameter_and_the_values_hold_the_one_of_the_model():
    r = screen({"screen_param": "tau_m"})
    assert r["param"] == "tau_m" and r["measure"] == "rate" and r["baseline"] == 10.0
    assert r["values"] == [5.0, 7.5, 10.0, 12.5, 15.0] and len(r["results"]) == 5
    assert r["current"] == pytest.approx(560.0)  # 1.5 times the onset (375 pA)
    # a leaky neuron driven by 560 pA stays under the threshold when tau_m is small, and fires when it is long
    assert r["results"][0] == 0.0 and r["results"][-1] > 0.0


def test_the_onset_falls_as_the_membrane_gets_slower_and_is_375_pa_for_the_model_itself():
    r = screen({"screen_param": "tau_m", "screen_measure": "onset", "screen_points": 3})
    assert r["values"] == [5.0, 10.0, 15.0]
    assert r["results"][0] > r["results"][1] > r["results"][2]
    assert r["results"][1] == pytest.approx(375.0, rel=0.02)


def test_the_response_to_a_spike_is_measured_with_one_weight_for_every_value():
    r = screen({"screen_param": "tau_m", "screen_measure": "psp"})
    assert r["port"] == "spikes" and r["weight"] > 0 and r["current"] is None
    assert all(x > 0 for x in r["results"])


def test_a_parameter_that_is_not_asked_for_is_chosen_from_the_usual_ones_and_an_unknown_one_says_so():
    assert screen()["param"] == "tau_m"
    assert choose_parameter({"a": 0.0, "b": 2.0}, None) == "b"
    missing = screen({"screen_param": "nothing"})
    assert missing["param"] is None and missing["values"] == [] and "no parameter nothing" in missing["message"]


def test_a_model_without_a_current_or_a_spike_port_says_what_is_missing_and_makes_no_figure():
    class Bare(Leaky):
        def __init__(self, dt):
            super().__init__(dt)
            del self.B_.I_stim
            del self.P_.I_e

        def get_spiking_input_ports(self):
            return []

    bare = Model(make=Bare, name="bare", units={})
    no_current = screen({"screen_measure": "rate"}, bare)
    assert no_current["values"] == [] and "no current input" in no_current["message"]
    no_port = screen({"screen_measure": "psp"}, bare)
    assert no_port["values"] == [] and "no spike input port" in no_port["message"]


def test_the_value_of_the_parameter_is_written_into_the_neuron_and_the_internals_are_made_again():
    seen = []

    class Recomputing(Leaky):
        def recompute_internal_variables(self, step):
            seen.append((self.P_.tau_m, step))

    neuron = changed(Model(make=Recomputing), "tau_m", 33.0).make(0.1)
    assert neuron.P_.tau_m == 33.0 and seen == [(33.0, 0.1)]


def test_the_values_run_from_a_factor_to_a_factor_of_the_value_of_the_model_and_a_zero_is_taken_as_one():
    assert values_for(-70.0, 0.5, 1.5, 3) == [-105.0, -70.0, -35.0]
    assert values_for(0.0, 0.5, 1.5, 3) == [0.5, 1.0, 1.5]


def test_the_screen_comes_last_and_depends_on_its_own_settings_and_the_weight_only():
    assert PARTS[-1] == "screen"
    order = [e["part"] for e in characterise_events(model(), parse_options(QUICK), ["fi", "screen"])]
    assert order.index("fi_plan") < order.index("screen")
    assert "screen_param" in PART_KEYS["screen_panel"] and "fi_points" not in PART_KEYS["screen_panel"]
    assert part_options("screen", parse_options({"fi_max": 9.0})) == part_options("screen", parse_options({}))


def test_the_meta_lists_the_parameters_with_their_values_for_the_choice_of_one():
    meta = next(e["data"] for e in characterise_events(model(), parse_options(QUICK), []) if e["part"] == "meta")
    by = {p["name"]: p["value"] for p in meta["parameters"]}
    assert by["tau_m"] == 10.0 and by["V_th"] == -55.0


def test_a_kept_screen_is_served_as_it_was_and_is_done_once_it_has_come():
    result = characterise(model(), parse_options(QUICK), ["screen"])
    again = fresh()
    for event in events_of("screen", result["screen"]):
        merge(again, event)
    assert again["screen"] == result["screen"] and part_done(again, "screen", {"screen"})
    assert list(events_of("screen", None)) == []


@pytest.mark.parametrize(
    "bad",
    [
        {"screen_measure": "voltage"},
        {"screen_measure": 3},
        {"screen_param": "tau m"},
        {"screen_param": "a;b"},
        {"screen_param": 7},
        {"screen_param": "x" * 65},
        {"screen_points": 1},
        {"screen_from": 2.0, "screen_to": 1.0},
        {"screen_duration": 1.0},
    ],
)
def test_the_settings_of_the_screen_are_checked(bad):
    with pytest.raises(ValueError):
        parse_options(bad)


def test_an_empty_name_means_automatic_and_a_name_is_kept():
    assert parse_options({"screen_param": ""})["screen_param"] is None
    assert parse_options({"screen_param": "tau_m"})["screen_param"] == "tau_m"


# -- two parameters at once --------------------------------------------------------------------------------------


def test_with_a_second_parameter_the_measure_is_made_for_every_pair_and_the_grid_has_a_row_for_each_second_value():
    r = screen({"screen_param": "tau_m", "screen_param2": "V_th", "screen_points2": 3, "screen_measure": "onset"})
    assert r["param2"] == "V_th" and r["values2"] == [-82.5, -55.0, -27.5] and r["baseline2"] == -55.0
    assert r["results"] == [] and len(r["grid"]) == 3 and all(len(row) == 5 for row in r["grid"])
    below, own, above = r["grid"]
    assert below == [None] * 5  # a threshold under the leak potential: the neuron fires with no current at all
    assert own[2] == pytest.approx(375.0, rel=0.02) and own[0] > own[-1]  # onset (V_th - E_L) * C_m / tau_m
    assert all(a > b for a, b in zip(above, own, strict=True))  # a higher threshold needs more current


def test_a_second_parameter_that_is_the_first_or_is_not_there_says_so_and_none_is_one_parameter():
    assert "choose another" in screen({"screen_param": "tau_m", "screen_param2": "tau_m"})["message"]
    assert "no parameter nothing" in screen({"screen_param2": "nothing"})["message"]
    one = screen({"screen_param": "tau_m"})
    assert "grid" not in one and one["results"] and "param2" not in one


def test_a_grid_that_runs_out_of_time_keeps_the_rows_it_began_and_is_not_whole(monkeypatch):
    from characterise_support import model as base_model
    from nestml_codium.model.characterise import suite as suite_module
    from nestml_codium.model.characterise.budget import Budget

    class Clock:
        now = 0.0

        def __call__(self):
            self.now += 1.0
            return self.now

    monkeypatch.setattr(suite_module, "Budget", lambda limit: Budget(limit, Clock()))
    opts = parse_options({**QUICK, "screen_param2": "V_th", "screen_points2": 4, "part_budget": 5.0})
    r = characterise(base_model(), opts, ["screen"])["screen"][0]
    assert r["incomplete"]["of"] == 20 and r["incomplete"]["done"] < 20
    assert len(r["values2"]) == len(r["grid"]) < 4
    assert not part_done({"screen": [r]}, "screen", {"screen"})


def test_the_second_parameter_and_its_values_are_settings_that_are_checked_and_part_of_the_screen():
    assert parse_options({"screen_param2": ""})["screen_param2"] is None
    assert parse_options({"screen_param2": "V_th", "screen_points2": 3})["screen_points2"] == 3
    for bad in ({"screen_param2": "a b"}, {"screen_points2": 1}, {"screen_points2": 8}):
        with pytest.raises(ValueError):
            parse_options(bad)
    assert {"screen_param2", "screen_points2"} <= set(PART_KEYS["screen_panel"])
