"""A regular spike train, besides the Poisson one."""

import pytest
from characterise_support import model
from nestml_codium.model.characterise.options import PART_KEYS, parse_options, part_options
from nestml_codium.model.characterise.suite import characterise
from nestml_codium.model.characterise.train import regular_times


def test_a_regular_train_has_a_spike_every_interval_the_first_half_an_interval_in():
    assert regular_times(100.0, 50.0) == [5.0, 15.0, 25.0, 35.0, 45.0]
    assert regular_times(0.0, 100.0) == [] and regular_times(100.0, 3.0) == []


def test_a_regular_train_stays_inside_the_run_and_is_limited():
    times = regular_times(7.0, 1000.0)
    assert all(0 < t < 1000 for t in times) and len(times) == 7
    assert len(regular_times(1e5, 2000.0)) <= 5000


def test_the_kind_is_a_setting_that_is_checked_and_belongs_to_the_train_only():
    assert parse_options(None)["train_kind"] == 0 and parse_options({"train_kind": 1.0})["train_kind"] == 1
    for bad in ({"train_kind": 2}, {"train_kind": -1}, {"train_kind": "regular"}):
        with pytest.raises(ValueError):
            parse_options(bad)
    assert "train_kind" in PART_KEYS["train"] and "train_kind" not in PART_KEYS["sweep"]
    assert part_options("train", parse_options({"train_kind": 1}))["train_kind"] == 1


def test_the_train_figure_is_regular_when_asked_and_says_so_and_the_seed_does_not_matter():
    opts = {"train_rate": 100.0, "train_duration": 200.0, "train_kind": 1}
    one = characterise(model(), parse_options({**opts, "train_seed": 1}), ["train"])["train"][0]
    two = characterise(model(), parse_options({**opts, "train_seed": 7}), ["train"])["train"][0]
    assert one["kind"] == "regular" and one["inputs"] == two["inputs"] == regular_times(100.0, 200.0)
    poisson = characterise(model(), parse_options({**opts, "train_kind": 0}), ["train"])["train"][0]
    assert poisson["kind"] == "poisson" and poisson["inputs"] != one["inputs"]
