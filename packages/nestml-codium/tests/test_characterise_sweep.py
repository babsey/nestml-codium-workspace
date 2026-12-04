"""The rate sweep of the spike train."""

import sys

import pytest
from characterise_support import Leaky, model
from nestml_codium.model.characterise.events import fresh, merge
from nestml_codium.model.characterise.experiments import Model
from nestml_codium.model.characterise.options import parse_options
from nestml_codium.model.characterise.runner import Characteriser
from nestml_codium.model.characterise.suite import characterise_events
from nestml_codium.model.characterise.train import (
    sweep_plan,
    sweep_points,
    train_response,
)


def test_the_sweep_goes_from_zero_to_twice_the_rate_of_the_train_by_default_with_the_weight_of_the_train():
    train = [{"port": "exc", "weight": 7.0}, {"port": "inh", "weight": 3.0}]
    plan = sweep_plan(parse_options({"train_rate": 150.0, "sweep_points": 4, "sweep_duration": 400.0}), train)
    assert plan["duration"] == 400.0
    assert [p["rates"] for p in plan["ports"]] == [[0.0, 100.0, 200.0, 300.0]] * 2
    assert [(p["port"], p["weight"]) for p in plan["ports"]] == [("exc", 7.0), ("inh", 3.0)]
    top = sweep_plan(parse_options({"sweep_max": 50.0, "sweep_points": 3}), train)
    assert top["ports"][0]["rates"] == [0.0, 25.0, 50.0]


def test_the_sweep_answers_with_more_spikes_for_a_higher_input_rate_and_is_the_same_every_time():
    opts = parse_options({"train_rate": 200.0, "sweep_points": 5, "sweep_duration": 500.0})
    names = ["V_m", "refr_t"]
    train = train_response(model(), opts, "V_m", names, ["spikes"], -55.0)
    plan = sweep_plan(opts, train)
    points = list(sweep_points(model(), opts, plan))
    assert [p["rate"] for p in points] == plan["ports"][0]["rates"] and {p["port"] for p in points} == {"spikes"}
    outs = [p["out"] for p in points]
    assert outs[0] == 0 and outs[-1] > 0 and outs == sorted(outs)
    assert list(sweep_points(model(), opts, plan)) == points  # the seeds are fixed: the same curve


def test_the_sweep_events_add_up_to_a_curve_for_each_port_and_a_rate_not_done_has_no_output():
    result = fresh()
    plan = {
        "duration": 500.0,
        "ports": [
            {"port": "a", "weight": 2.0, "rates": [0.0, 50.0]},
            {"port": "b", "weight": 1.0, "rates": [0.0, 50.0]},
        ],
    }
    merge(result, {"part": "sweep_plan", "data": plan})
    assert result["sweep"][1] == {
        "port": "b",
        "weight": 1.0,
        "duration": 500.0,
        "rates": [0.0, 50.0],
        "outputs": [None, None],
    }
    merge(result, {"part": "sweep_point", "data": {"port": "b", "rate": 50.0, "out": 12.0}})
    assert result["sweep"][1]["outputs"] == [None, 12.0] and result["sweep"][0]["outputs"] == [None, None]


def test_the_settings_of_the_sweep_are_checked():
    assert (
        parse_options({"sweep_max": None})["sweep_max"] is None
        and parse_options({"sweep_points": 5.0})["sweep_points"] == 5
    )
    for bad in ({"sweep_points": 1}, {"sweep_points": 42}, {"sweep_max": 0}, {"sweep_duration": 50}):
        with pytest.raises(ValueError):
            parse_options(bad)


# -- an inhibitory port is not in the rate sweep -------------------------------------------------------------


class TwoPorts(Leaky):
    """An excitatory and an inhibitory spike port: a spike on `inh` lowers the membrane potential."""

    def handle(self, t, w, port):
        self.jump += abs(w) * 0.01 * (-1 if port == "inh" else 1)

    def get_spiking_input_ports(self):
        return ["exc", "inh"]


def test_the_train_says_whether_a_port_excites_or_inhibits_from_what_one_spike_does_to_the_membrane():
    opts = parse_options({"train_rate": 100.0, "train_duration": 100.0})
    exc, inh = train_response(Model(make=TwoPorts, name="t"), opts, "V_m", ["V_m"], ["exc", "inh"], -55.0)
    assert (exc["effect"], inh["effect"]) == ("excitatory", "inhibitory")
    [single] = train_response(model(), opts, "V_m", ["V_m"], ["spikes"], -55.0)
    assert single["effect"] == "excitatory"  # also when the weight is given
    given = parse_options({"train_rate": 100.0, "train_duration": 100.0, "train_weight": 5.0})
    assert (
        train_response(Model(make=TwoPorts, name="t"), given, "V_m", ["V_m"], ["inh"], -55.0)[0]["effect"]
        == "inhibitory"
    )


def test_the_sweep_leaves_out_the_inhibitory_ports_and_the_events_say_which():
    opts = parse_options({"train_rate": 100.0, "train_duration": 100.0, "sweep_points": 3, "sweep_duration": 100.0})
    train = train_response(Model(make=TwoPorts, name="t"), opts, "V_m", ["V_m"], ["exc", "inh"], -55.0)
    assert [p["port"] for p in sweep_plan(opts, train)["ports"]] == ["exc"]
    events = list(characterise_events(Model(make=TwoPorts, name="t", continuous=[("I_stim", "pA")]), opts))
    plan = next(e["data"] for e in events if e["part"] == "sweep_plan")
    assert [p["port"] for p in plan["ports"]] == ["exc"]
    assert {e["data"]["port"] for e in events if e["part"] == "sweep_point"} == {"exc"}
    notes = [n for e in events if e["part"] == "notes" for n in e["data"]]
    assert not any("inhibitory" in n for n in notes)  # the sweep shows which ports it has: no note for the others
    assert [t["port"] for t in next(e["data"] for e in events if e["part"] == "train")] == [
        "exc",
        "inh",
    ]  # but it has a train


def test_a_model_with_only_inhibitory_ports_has_a_sweep_of_none():
    class OnlyInh(TwoPorts):
        def get_spiking_input_ports(self):
            return ["inh"]

    opts = parse_options({"train_rate": 100.0, "train_duration": 100.0})
    train = train_response(Model(make=OnlyInh, name="t"), opts, "V_m", ["V_m"], ["inh"], -55.0)
    assert sweep_plan(opts, train)["ports"] == []


TWO_PORTS = """model two_ports:
    state:
        V_m mV = E_L
    equations:
        V_m' = -(V_m - E_L) / tau_m + I_stim / C_m
    parameters:
        tau_m ms = 10 ms
        C_m pF = 250 pF
        E_L mV = -70 mV
        V_reset mV = -70 mV
        V_th mV = -55 mV
    input:
        exc_spikes <- excitatory spike
        inh_spikes <- inhibitory spike
        I_stim pA <- continuous
    output:
        spike
    update:
        integrate_odes()
    onReceive(exc_spikes):
        V_m += exc_spikes * 1 mV * s
    onReceive(inh_spikes):
        V_m -= inh_spikes * 1 mV * s
    onCondition(V_m >= V_th):
        V_m = V_reset
        emit_spike()
"""


def test_with_real_nestml_an_excitatory_and_an_inhibitory_port_have_trains_but_only_the_first_is_swept():
    options = {"fi_points": 2, "fi_duration": 50.0, "sweep_points": 3, "sweep_duration": 200.0}
    r = Characteriser(sys.executable).run(TWO_PORTS, options)
    assert r["verdict"] == "ok", r["detail"]
    assert {t["port"]: t["effect"] for t in r["train"]} == {"exc_spikes": "excitatory", "inh_spikes": "inhibitory"}
    assert [s["port"] for s in r["sweep"]] == ["exc_spikes"]
    assert not any("inhibitory" in n for n in r["notes"])


# -- one part at a time: changing a setting makes again only the parts that depend on it ----------------------
