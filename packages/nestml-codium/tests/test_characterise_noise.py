"""A bursting spike train and a noisy current."""

import pytest
from characterise_support import model
from nestml_codium.model.characterise.events import events_of, fresh, merge, part_done
from nestml_codium.model.characterise.options import PART_KEYS, PARTS, parse_options, part_options
from nestml_codium.model.characterise.suite import characterise, characterise_events
from nestml_codium.model.characterise.train import bursting_times

QUICK = {"fi_points": 3, "fi_duration": 50.0}


def test_a_bursting_train_has_bursts_of_five_spikes_five_milliseconds_apart_at_the_mean_rate():
    times = bursting_times(50.0, 1000.0)  # 50 Hz: a burst of 5 every 100 ms
    assert times[:5] == [50.0, 55.0, 60.0, 65.0, 70.0] and times[5] == 150.0
    assert len(times) == 50 and all(t < 1000 for t in times)
    assert bursting_times(0.0, 100.0) == []


def test_bursts_do_not_overlap_and_the_train_is_limited():
    times = bursting_times(1000.0, 500.0)  # faster than a burst is long: bursts follow each other
    assert times == sorted(times) and len(set(times)) == len(times)
    assert len(bursting_times(1e5, 2000.0)) <= 5000


def test_the_train_figure_is_bursting_for_kind_two_and_the_kind_is_still_checked():
    opts = {"train_rate": 50.0, "train_duration": 400.0, "train_kind": 2}
    run = characterise(model(), parse_options(opts), ["train"])["train"][0]
    assert run["kind"] == "bursting" and run["inputs"] == bursting_times(50.0, 400.0)
    with pytest.raises(ValueError):
        parse_options({"train_kind": 3})


def test_the_burst_is_a_number_of_spikes_and_a_gap_that_are_checked_and_that_the_train_is_kept_by():
    times = bursting_times(20.0, 1000.0, 3, 10.0)  # a burst of 3 spikes every 150 ms, the first at 75 ms
    assert times[:6] == [75.0, 85.0, 95.0, 225.0, 235.0, 245.0]
    assert bursting_times(20.0, 1000.0) == bursting_times(20.0, 1000.0, 5, 5.0)  # the defaults are the old burst
    opts = parse_options(
        {"train_rate": 20.0, "train_duration": 400.0, "train_kind": 2, "burst_spikes": 3, "burst_gap": 10}
    )
    run = characterise(model(), opts, ["train"])["train"][0]
    assert run["inputs"] == bursting_times(20.0, 400.0, 3, 10.0) and run["burst"] == {"spikes": 3, "gap": 10.0}
    assert "burst" not in characterise(model(), parse_options(QUICK), ["train"])["train"][0]  # Poisson: none
    assert {"burst_spikes", "burst_gap"} <= set(PART_KEYS["train"]) and not {"burst_spikes", "burst_gap"} & set(
        PART_KEYS["sweep"]
    )
    for bad in ({"burst_spikes": 1}, {"burst_spikes": 51}, {"burst_gap": 0.1}, {"burst_gap": 101}):
        with pytest.raises(ValueError):
            parse_options(bad)


def test_the_noise_is_around_a_mean_below_the_onset_by_default_and_says_the_rate():
    r = characterise(model(), parse_options(QUICK), ["noise"])["noise"]
    assert r["mean"] == pytest.approx(300.0) and r["std"] == pytest.approx(110.0) and r["duration"] == 500.0
    assert r["rate"] == pytest.approx(len(r["spikes"]) * 2.0, rel=0.01) and r["seed"] == 1
    assert len(r["spikes"]) > 0  # the noise carries the neuron over its onset now and then


def test_the_same_seed_gives_the_same_noise_and_another_seed_another_one():
    one = characterise(model(), parse_options({**QUICK, "noise_seed": 3}), ["noise"])["noise"]
    again = characterise(model(), parse_options({**QUICK, "noise_seed": 3}), ["noise"])["noise"]
    other = characterise(model(), parse_options({**QUICK, "noise_seed": 4}), ["noise"])["noise"]
    assert one["spikes"] == again["spikes"] and one["series"] == again["series"]
    assert one["series"] != other["series"]


def test_without_noise_the_current_is_constant_and_a_given_mean_and_std_are_used():
    still = characterise(model(), parse_options({**QUICK, "noise_std": 0, "noise_mean": 100}), ["noise"])["noise"]
    assert still["mean"] == 100.0 and still["std"] == 0.0 and still["spikes"] == []
    flat = still["series"]["V_m"]
    assert flat == sorted(flat)  # nothing disturbs the rise of the membrane to its rest value


def test_the_noise_comes_after_the_ramp_and_before_the_curve_and_has_settings_of_its_own():
    assert PARTS.index("ramp") < PARTS.index("noise") < PARTS.index("fi")
    order = [e["part"] for e in characterise_events(model(), parse_options(QUICK), ["ramp", "noise", "fi"])]
    assert order.index("ramp") < order.index("noise") < order.index("fi_plan")
    assert PART_KEYS["noise"] == [
        "step",
        "noise_mean",
        "noise_std",
        "noise_duration",
        "noise_seed",
        "noise_kind",
        "noise_tau",
    ]
    assert part_options("noise", parse_options({"ramp_max": 5})) == part_options("noise", parse_options(None))


@pytest.mark.parametrize("bad", [{"noise_std": -1}, {"noise_duration": 1.0}, {"noise_seed": -1}, {"noise_mean": "x"}])
def test_the_settings_of_the_noise_are_checked(bad):
    with pytest.raises(ValueError):
        parse_options(bad)


def test_a_kept_noise_makes_the_same_events_again():
    made = next(e for e in characterise_events(model(), parse_options(QUICK), ["noise"]) if e["part"] == "noise")
    assert list(events_of("noise", made["data"])) == [made]
    result = fresh()
    merge(result, made)
    assert result["noise"] == made["data"] and part_done(result, "noise", {"noise"})


def test_an_ornstein_uhlenbeck_current_has_the_mean_and_the_std_and_forgets_after_its_time_constant():
    import math
    import random
    import statistics

    from nestml_codium.model.characterise.experiments import ou_drive

    drive = ou_drive(100.0, 20.0, 10.0, random.Random(3))
    values = [drive(t * 0.1) for t in range(200_000)]  # 20 s: about 2000 correlation times
    assert statistics.fmean(values) == pytest.approx(100.0, abs=2.0)
    assert statistics.pstdev(values) == pytest.approx(20.0, rel=0.1)
    mean = statistics.fmean(values)

    def correlation(lag):  # lag in samples
        pairs = list(zip(values, values[lag:], strict=False))
        return sum((a - mean) * (b - mean) for a, b in pairs) / len(pairs) / statistics.pvariance(values)

    assert correlation(100) == pytest.approx(math.exp(-1.0), abs=0.05)  # 10 ms later: 1/e
    assert correlation(500) == pytest.approx(0.0, abs=0.05)  # 50 ms later: gone


def test_the_ou_process_does_not_depend_on_the_step():
    import random
    import statistics

    from nestml_codium.model.characterise.experiments import ou_drive

    for step in (0.05, 0.5):
        drive = ou_drive(0.0, 10.0, 10.0, random.Random(1))
        values = [drive(i * step) for i in range(int(40_000 / step))]
        assert statistics.pstdev(values) == pytest.approx(10.0, rel=0.1)


def test_the_noise_figure_says_its_kind_and_the_ou_settings_are_checked_and_kept_by_the_noise_only():
    white = characterise(model(), parse_options(QUICK), ["noise"])["noise"]
    assert white["kind"] == "white" and "tau" not in white
    ou = characterise(model(), parse_options({**QUICK, "noise_kind": 1, "noise_tau": 25}), ["noise"])["noise"]
    assert ou["kind"] == "ou" and ou["tau"] == 25.0 and ou["mean"] == white["mean"] and ou["std"] == white["std"]
    assert ou["spikes"] != white["spikes"]
    again = characterise(model(), parse_options({**QUICK, "noise_kind": 1, "noise_tau": 25}), ["noise"])["noise"]
    assert again["spikes"] == ou["spikes"]  # the same seed, the same current
    assert {"noise_kind", "noise_tau"} <= set(PART_KEYS["noise"])
    assert not {"noise_kind", "noise_tau"} & {k for part, keys in PART_KEYS.items() if part != "noise" for k in keys}
    for bad in ({"noise_kind": 2}, {"noise_kind": -1}, {"noise_tau": 0.01}, {"noise_tau": 5000}):
        with pytest.raises(ValueError):
            parse_options(bad)
