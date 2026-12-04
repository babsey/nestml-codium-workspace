"""The f-I curve's fine segment, the Poisson train and the events of a run."""

from types import SimpleNamespace

import pytest
from characterise_support import Leaky, model
from nestml_codium.model.characterise.events import fresh, merge
from nestml_codium.model.characterise.experiments import Model, fi_curve
from nestml_codium.model.characterise.options import parse_options
from nestml_codium.model.characterise.suite import characterise, characterise_events
from nestml_codium.model.characterise.train import (
    auto_weight,
    poisson_times,
    train_response,
    unit_area,
)


def test_the_f_i_curve_has_a_fine_segment_of_small_steps_around_the_current_at_which_the_neuron_starts_to_fire():
    opts = parse_options(
        {"fi_points": 5, "fi_duration": 300.0, "sweep_points": 3, "sweep_duration": 100.0}
    )  # 10 below, the onset, 10 above: 1 pA apart
    cur = {"name": "I_stim", "via": "port"}
    fi = fi_curve(model(), opts, cur, 750.0, onset=375.0)
    fine = fi["fine"]
    assert fine["onset"] == 375.0 and fine["step"] == 1.0
    assert fine["currents"] == [365.0 + k for k in range(21)]  # 365 ... 375 ... 385
    assert len(fine["rates"]) == 21 and fine["rates"] == sorted(fine["rates"]) and fine["rates"][-1] > 0
    by = dict(zip(fine["currents"], fine["rates"], strict=True))
    assert by[365.0] == 0 and by[375.0] == 0  # nothing at or below the rheobase
    assert by[376.0] > 0  # and it fires from the first current above it
    # the whole curve: the even steps outside the segment and the segment itself, once each, in order
    assert fi["currents"] == sorted(set(fi["currents"]))
    assert set(fine["currents"]) <= set(fi["currents"])
    assert not [c for c in fi["currents"] if 365.0 < c < 385.0 and c not in fine["currents"]]
    assert fi["currents"][0] == 0 and fi["currents"][-1] == 750.0
    assert dict(zip(fi["currents"], fi["rates"], strict=True))[385.0] == fine["rates"][-1]


def test_the_step_and_the_number_below_and_above_are_settings_and_zero_and_zero_leaves_the_segment_out():
    cur = {"name": "I_stim", "via": "port"}
    base = {"fi_points": 3, "fi_duration": 100.0, "sweep_points": 3, "sweep_duration": 100.0}
    opts = parse_options({**base, "fi_fine_before": 2, "fi_fine_after": 3, "fi_fine_step": 0.5})
    fi = fi_curve(model(), opts, cur, 750.0, onset=375.0)
    assert fi["fine"]["currents"] == [374.0, 374.5, 375.0, 375.5, 376.0, 376.5]
    only_above = fi_curve(model(), parse_options({**base, "fi_fine_before": 0, "fi_fine_after": 2}), cur, 750.0, 375.0)
    assert only_above["fine"]["currents"] == [375.0, 376.0, 377.0]
    none = fi_curve(model(), parse_options({**base, "fi_fine_before": 0, "fi_fine_after": 0}), cur, 750.0, onset=375.0)
    assert none["fine"] is None and none["currents"] == [0.0, 375.0, 750.0]


def test_the_fine_segment_does_not_go_below_zero_current():
    cur = {"name": "I_stim", "via": "port"}
    opts = parse_options(
        {"fi_points": 2, "fi_duration": 50.0, "sweep_points": 3, "sweep_duration": 100.0, "fi_fine_step": 2.0}
    )
    fi = fi_curve(model(), opts, cur, 100.0, onset=5.0)
    assert fi["fine"]["currents"][0] == 1.0 and min(fi["currents"]) == 0.0  # 5 - 2*4 would be -3, -1: left out


def test_without_a_formula_for_the_current_of_onset_it_is_measured_and_the_fine_segment_is_there_all_the_same():
    class Odd(Leaky):  # no tau_m and no g_L: nothing tells where it starts to fire
        def __init__(self, dt):
            super().__init__(dt)
            del self.P_.tau_m

        def step(self, t, dt):
            self.S_.V_m += dt * (-(self.S_.V_m - self.P_.E_L) / 10.0 + getattr(self.B_, "I_stim", 0.0) / self.P_.C_m)
            if self.S_.V_m >= self.P_.V_th:
                self.S_.V_m = self.P_.V_reset
                self.emit_spike(t)

    r = characterise(Model(make=Odd, name="odd", continuous=[("I_stim", "pA")]), parse_options({"fi_points": 3}))
    fine = r["fi"]["fine"]
    assert fine is not None and 375 <= fine["onset"] <= 376 and not r["fi"]["no_onset"]
    assert not any("fine steps" in n for n in r["notes"])


def test_a_bad_fine_setting_is_refused():
    for bad in ({"fi_fine_before": 51}, {"fi_fine_after": -1}, {"fi_fine_step": 0}, {"fi_fine_after": 2.5 + 1e999}):
        with pytest.raises(ValueError):
            parse_options(bad)


# -- the spike train at a rate ------------------------------------------------------------------------


def test_a_poisson_train_has_about_rate_times_duration_spikes_inside_the_run_and_the_same_seed_gives_the_same_train():
    times = poisson_times(200.0, 5000.0, seed=3)
    assert 850 < len(times) < 1150  # 1000 expected
    assert times == sorted(times) and all(0 <= t < 5000 for t in times)
    assert times == poisson_times(200.0, 5000.0, seed=3) and times != poisson_times(200.0, 5000.0, seed=4)
    assert poisson_times(0.0, 100.0, seed=1) == [] and poisson_times(-5.0, 100.0, seed=1) == []


def test_a_train_is_limited_so_that_the_result_stays_small():
    assert len(poisson_times(1e5, 2000.0, seed=1)) == 5000


def test_the_automatic_weight_drives_the_neuron_to_nine_tenths_of_the_way_to_its_threshold():
    assert auto_weight(0.1, 15.0, 200.0) == 670.0  # 0.9 * 15 / (0.2 per ms * 0.1 mV ms) = 675, to two digits
    assert auto_weight(-0.1, 15.0, 200.0) == 670.0  # an inhibitory response: the same size
    assert auto_weight(0.0, 15.0, 200.0) == 1.0 and auto_weight(0.1, None, 200.0) == 1.0
    assert auto_weight(0.1, -3.0, 200.0) == 1.0 and auto_weight(0.1, 15.0, 0.0) == 1.0
    assert auto_weight(1e9, 15.0, 200.0) >= 1e-3 and auto_weight(1e-9, 15.0, 200.0) == 1e5  # clamped


def test_the_area_under_the_response_to_one_spike_is_measured_by_a_run():
    assert unit_area(model(), 0.1, "V_m", "spikes") == pytest.approx(0.1, rel=0.2)  # jump 0.01 mV, tau 10 ms


def test_the_train_response_uses_the_weight_that_is_given_or_works_one_out_and_is_the_same_every_time():
    opts = parse_options({"train_rate": 300.0, "train_duration": 400.0})
    names = ["V_m", "refr_t"]
    [auto] = train_response(model(), opts, "V_m", names, ["spikes"], -55.0)
    assert auto["weight"] > 100 and auto["rate"] == 300.0 and auto["seed"] == 1  # a tiny jump per unit: scaled up
    assert auto["spikes"] and all(0 <= t < 400 for t in auto["inputs"])
    assert train_response(model(), opts, "V_m", names, ["spikes"], -55.0)[0]["spikes"] == auto["spikes"]
    given = parse_options({"train_rate": 300.0, "train_duration": 400.0, "train_weight": 7.0})
    assert train_response(model(), given, "V_m", names, ["spikes"], -55.0)[0]["weight"] == 7.0
    seeded = parse_options({"train_rate": 300.0, "train_duration": 400.0, "train_seed": 9})
    assert train_response(model(), seeded, "V_m", names, ["spikes"], -55.0)[0]["inputs"] != auto["inputs"]


def test_each_spike_port_gets_a_train_of_its_own():
    class Two(Leaky):
        def get_spiking_input_ports(self):
            return ["exc", "inh"]

    opts = parse_options({"train_rate": 100.0, "train_duration": 300.0})
    exc, inh = train_response(Model(make=Two, name="two"), opts, "V_m", ["V_m"], ["exc", "inh"], -55.0)
    assert exc["port"] == "exc" and inh["port"] == "inh" and exc["seed"] != inh["seed"]
    assert exc["inputs"] != inh["inputs"]


def test_the_settings_of_the_train_are_checked_and_the_weight_may_be_left_to_the_model():
    assert parse_options({"train_weight": None})["train_weight"] is None
    assert parse_options({"train_seed": 5.0})["train_seed"] == 5
    for bad in (
        {"train_rate": 0},
        {"train_rate": 1e6},
        {"train_duration": 10},
        {"train_seed": -1},
        {"train_seed": 1e9},
    ):
        with pytest.raises(ValueError):
            parse_options(bad)


def test_the_characterisation_has_a_train_for_each_spike_port_and_none_without_one():
    r = characterise(
        model(), parse_options({"fi_points": 2, "fi_duration": 50.0, "sweep_points": 3, "sweep_duration": 100.0})
    )
    assert [t["port"] for t in r["train"]] == ["spikes"]

    class NoPort(Leaky):
        def get_spiking_input_ports(self):
            return []

    assert (
        characterise(
            Model(make=NoPort, name="n"),
            parse_options({"fi_points": 2, "fi_duration": 50.0, "sweep_points": 3, "sweep_duration": 100.0}),
        )["train"]
        == []
    )


# -- the parts one at a time: the quick figures are there while the f-I curve is still being made ---------------


def test_the_parts_come_in_order_and_the_slow_f_i_curve_comes_last_a_point_at_a_time():
    opts = parse_options(
        {
            "fi_points": 3,
            "fi_duration": 100.0,
            "sweep_points": 3,
            "sweep_duration": 100.0,
            "fi_fine_before": 1,
            "fi_fine_after": 1,
        }
    )
    events = list(characterise_events(model(), opts))
    parts = [e["part"] for e in events]
    assert parts[:2] == ["meta", "notes"]  # the facts and the notes at once
    assert parts[2:5] == ["psp", "train", "mix"]  # the quick figures first
    assert parts[5] == "sweep_plan"  # then the rate sweep, a point for each input rate and spike port
    pulse = parts.index("pulse")
    assert set(parts[6:pulse]) == {"sweep_point"}
    assert len(parts[6:pulse]) == len(events[5]["data"]["ports"][0]["rates"])
    swept = parts.index("fi_plan")
    # the pulse, the ramp, the noise, then the f-I curve last, a point at a time
    assert parts[pulse + 1 : pulse + 3] == ["ramp", "noise"] and pulse == swept - 3
    assert parts[-1] == "screen"  # the screen of a parameter is the last
    assert set(parts[swept + 1 : -1]) == {"fi_point"}
    plan = events[swept]["data"]
    assert len(parts[swept + 1 : -1]) == len(plan["currents"]) and plan["fine"]["currents"] == [374.0, 375.0, 376.0]
    # a point for each current, in order
    assert [e["data"]["current"] for e in events[swept + 1 : -1]] == plan["currents"]


def test_adding_up_the_events_gives_the_result_and_a_current_not_done_yet_has_no_rate():
    opts = parse_options({"fi_points": 3, "fi_duration": 100.0, "sweep_points": 3, "sweep_duration": 100.0})
    result = fresh()
    seen = []
    for event in characterise_events(model(), opts):
        merge(result, event)
        if event["part"] == "fi_plan":
            assert result["fi"]["rates"] == [None] * len(result["fi"]["currents"])
        if event["part"] == "fi_point":
            seen.append(len([r for r in result["fi"]["rates"] if r is not None]))
    assert seen == list(range(1, len(seen) + 1))  # the curve grows by a point
    assert None not in result["fi"]["rates"] and None not in result["fi"]["fine"]["rates"]
    assert result == characterise(model(), opts)
    assert result["psp"] and result["train"] and result["pulse"]["spikes"]


def test_merge_handles_every_kind_of_event():
    result = fresh()
    merge(result, {"part": "stage", "data": "generating"})  # not part of the result
    assert result == fresh()
    merge(result, {"part": "verdict", "data": {"verdict": "cannot_simulate", "detail": "x", "findings": []}})
    assert result["verdict"] == "cannot_simulate" and result["detail"] == "x"
    merge(result, {"part": "notes", "data": ["a", "b"]})
    merge(result, {"part": "notes", "data": ["c"]})
    assert result["notes"] == ["c"]  # the notes follow from the facts and the settings: the last list is the whole
    merge(result, {"part": "full", "data": {"verdict": "ok", "fi": None}})
    assert result == {"verdict": "ok", "fi": None}  # a kept result replaces everything


def test_a_model_without_a_current_input_has_no_f_i_events_at_all():
    class NoCurrent(Leaky):
        def __init__(self, dt):
            super().__init__(dt)
            self.B_ = SimpleNamespace()
            del self.P_.I_e

    parts = [e["part"] for e in characterise_events(Model(make=NoCurrent, name="n"), parse_options({}))]
    assert parts[:6] == [
        "meta",
        "notes",
        "psp",
        "train",
        "mix",
        "sweep_plan",
    ]  # a sweep needs no current: only spike input
    assert "pulse" not in parts and "fi_plan" not in parts
