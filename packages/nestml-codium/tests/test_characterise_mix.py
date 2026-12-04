"""A mix of trains: one run with a train on every spike port, the excitatory and the inhibitory ones at their rates."""

import pytest
from characterise_support import Leaky, model
from nestml_codium.model.characterise.experiments import Model
from nestml_codium.model.characterise.mix import NO_MIX, mix_rates
from nestml_codium.model.characterise.options import PART_KEYS, PARTS, parse_options
from nestml_codium.model.characterise.suite import characterise
from nestml_codium.model.characterise.train import poisson_times

QUICK = {"train_rate": 100.0, "mix_duration": 300.0}


class TwoPorts(Leaky):
    """The leaky fake with a second, inhibitory spike port (a spike lowers the membrane potential)."""

    def get_spiking_input_ports(self):
        return ["exc_spikes", "inh_spikes"]

    def handle(self, t, w, port):
        self.jump += (-1.0 if port == "inh_spikes" else 1.0) * abs(w) * 0.01


def two():
    return Model(make=TwoPorts, name="two", units={"V_m": "mV"}, continuous=[("I_stim", "pA")])


def test_the_mix_is_after_the_train_and_depends_on_its_weights_and_its_own_settings():
    assert PARTS.index("mix") == PARTS.index("train") + 1
    assert {"train_rate", "train_weight", "mix_exc_rate", "mix_inh_rate", "mix_duration", "mix_seed"} <= set(
        PART_KEYS["mix"]
    )
    assert "mix_seed" not in PART_KEYS["train"] and "mix_duration" not in PART_KEYS["sweep"]


def test_the_rates_default_to_the_train_and_a_share_of_it_and_can_be_set():
    assert mix_rates(parse_options({"train_rate": 100.0})) == (100.0, 30.0)
    assert mix_rates(parse_options({"mix_exc_rate": 80, "mix_inh_rate": 0})) == (80.0, 0.0)
    assert mix_rates(parse_options({"mix_exc_rate": 80})) == (80.0, pytest.approx(24.0))


def test_the_settings_are_checked():
    assert parse_options({"mix_seed": 4.0})["mix_seed"] == 4
    for bad in ({"mix_exc_rate": -1}, {"mix_inh_rate": 1e6}, {"mix_duration": 10}, {"mix_seed": -1}):
        with pytest.raises(ValueError):
            parse_options(bad)


def test_a_model_with_one_port_has_no_mix_and_says_so():
    assert characterise(model(), parse_options(QUICK), ["mix"])["mix"] == {"message": NO_MIX}


def test_every_port_gets_a_train_of_its_own_at_its_rate_and_the_run_is_one():
    opts = parse_options({**QUICK, "mix_inh_rate": 40.0, "mix_seed": 5})
    mix = characterise(two(), opts, ["mix"])["mix"]
    assert [(p["port"], p["rate"]) for p in mix["ports"]] == [("exc_spikes", 100.0), ("inh_spikes", 40.0)]
    assert mix["ports"][0]["inputs"] == poisson_times(100.0, 300.0, 5)
    assert mix["ports"][1]["inputs"] == poisson_times(40.0, 300.0, 6)  # a seed of its own
    assert mix["duration"] == 300.0 and mix["seed"] == 5 and len(mix["t"]) > 10
    assert mix["rate"] == pytest.approx(len(mix["spikes"]) / 0.3, rel=0.01)


def test_an_inhibitory_train_lowers_the_output_and_the_same_seed_gives_the_same_mix():
    base = {**QUICK, "train_rate": 200.0}
    with_inhibition = characterise(two(), parse_options({**base, "mix_inh_rate": 200.0}), ["mix"])["mix"]
    without = characterise(two(), parse_options({**base, "mix_inh_rate": 0.0}), ["mix"])["mix"]
    assert without["ports"][1]["inputs"] == []
    assert with_inhibition["rate"] <= without["rate"]
    again = characterise(two(), parse_options({**base, "mix_inh_rate": 200.0}), ["mix"])["mix"]
    assert again["spikes"] == with_inhibition["spikes"]
