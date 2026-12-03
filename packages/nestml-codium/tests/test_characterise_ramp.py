"""The response to a current that rises in a straight line."""

import pytest
from characterise_support import model
from nestml_codium.model.characterise.events import events_of, fresh, merge, part_done
from nestml_codium.model.characterise.options import PART_KEYS, PARTS, parse_options, part_options
from nestml_codium.model.characterise.suite import characterise, characterise_events

CURRENT = {"name": "I_stim", "unit": "pA", "via": "port"}
QUICK = {"fi_points": 3, "fi_duration": 50.0}


def test_the_ramp_goes_up_to_twice_the_onset_by_default_and_says_where_the_first_spike_came():
    r = characterise(model(), parse_options(QUICK), ["ramp"])["ramp"]
    assert r["maximum"] == pytest.approx(750.0) and r["duration"] == 500.0
    # the current is 375 pA at the middle of the run: a leaky neuron fires a little after it (its membrane lags)
    assert 375 <= r["first_spike_at"] <= 600
    assert r["spikes"] and r["t"][-1] > 490


def test_a_given_top_and_length_are_used_and_a_ramp_too_low_to_fire_has_no_first_spike():
    r = characterise(model(), parse_options({**QUICK, "ramp_max": 100, "ramp_duration": 100.0}), ["ramp"])["ramp"]
    assert r["maximum"] == 100.0 and r["duration"] == 100.0
    assert r["first_spike_at"] is None and r["spikes"] == []


def test_the_ramp_comes_after_the_pulse_and_before_the_slow_f_i_curve():
    assert PARTS.index("pulse") < PARTS.index("ramp") < PARTS.index("fi")
    order = [e["part"] for e in characterise_events(model(), parse_options(QUICK), ["pulse", "ramp", "fi"])]
    assert order.index("pulse") < order.index("ramp") < order.index("fi_plan")


def test_the_ramp_depends_on_its_own_settings_and_not_on_the_pulse_or_the_curve():
    assert PART_KEYS["ramp"] == ["step", "ramp_max", "ramp_duration"]
    one = part_options("ramp", parse_options({"pulse_amplitude": 300}))
    other = part_options("ramp", parse_options({"fi_duration": 100.0, "pulse_amplitude": 500}))
    assert one == other


@pytest.mark.parametrize("bad", [{"ramp_duration": 1.0}, {"ramp_duration": 1e9}, {"ramp_max": "high"}])
def test_the_settings_of_the_ramp_are_checked(bad):
    with pytest.raises(ValueError):
        parse_options(bad)


def test_a_kept_ramp_makes_the_same_events_again_and_is_done_when_its_event_came():
    events = list(characterise_events(model(), parse_options(QUICK), ["ramp"]))
    made = next(e for e in events if e["part"] == "ramp")
    again = list(events_of("ramp", made["data"]))
    assert again == [made]
    result = fresh()
    merge(result, made)
    assert result["ramp"] == made["data"] and part_done(result, "ramp", {"ramp"})
