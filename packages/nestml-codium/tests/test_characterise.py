"""The characterisation: settings, the experiments (on a fake neuron), and the whole path with real NESTML."""

import sys
from pathlib import Path
from types import SimpleNamespace

import pytest
from nestml_codium.model.characterise.experiments import Model, characterise, fi_curve, rheobase, simulate
from nestml_codium.model.characterise.options import DEFAULTS, parse_options
from nestml_codium.model.characterise.runner import Characteriser

EXAMPLE = Path(__file__).parents[3] / "examples" / "iaf_psc_delta.nestml"


# -- the settings --------------------------------------------------------------------------------------


def test_defaults_are_used_when_nothing_is_given():
    assert parse_options(None) == DEFAULTS and parse_options({}) == DEFAULTS


def test_a_given_setting_replaces_the_default_and_an_integer_stays_an_integer():
    opts = parse_options({"fi_points": 11.0, "weight": 2, "step": 0.05})
    assert opts["fi_points"] == 11 and isinstance(opts["fi_points"], int)
    assert opts["weight"] == 2.0 and opts["step"] == 0.05


def test_a_setting_that_can_be_worked_out_may_be_none():
    assert parse_options({"weight": None, "pulse_amplitude": None, "fi_max": None})["weight"] is None


@pytest.mark.parametrize(
    "bad",
    [
        {"nope": 1},
        {"step": 0},
        {"step": 5},
        {"step": "0.1"},
        {"step": float("nan")},
        {"step": True},
        {"fi_points": 1000},
        {"pulse_start": 100, "pulse_stop": 50},
        {"pulse_stop": 900, "pulse_total": 250},
        {"fi_duration": None},
        [1],
    ],
)
def test_bad_settings_are_refused(bad):
    with pytest.raises(ValueError):
        parse_options(bad)


# -- the experiments, on a neuron of their own ----------------------------------------------------------


class Leaky:
    """A leaky integrate-and-fire neuron with the surface of a generated one: S_, P_, B_, step, handle, emit_spike."""

    def __init__(self, dt):
        self.S_ = SimpleNamespace(V_m=-70.0, refr_t=0.0)
        self.P_ = SimpleNamespace(C_m=250.0, tau_m=10.0, E_L=-70.0, V_th=-55.0, V_reset=-70.0, I_e=0.0)
        self.B_ = SimpleNamespace(I_stim=0.0)
        self.emit_spike = lambda origin: None
        self.jump = 0.0

    def handle(self, t, w, port):
        self.jump += abs(w) * 0.01  # a small jump, so the automatic weight has something to scale

    def step(self, t, dt):
        i = getattr(self.B_, "I_stim", 0.0) + getattr(self.P_, "I_e", 0.0)
        self.S_.V_m += dt * (-(self.S_.V_m - self.P_.E_L) / self.P_.tau_m + i / self.P_.C_m) + self.jump
        self.jump = 0.0
        if self.S_.V_m >= self.P_.V_th:
            self.S_.V_m = self.P_.V_reset
            self.emit_spike(t)

    def get_spiking_input_ports(self):
        return ["spikes"]


def model(**kw):
    return Model(make=Leaky, name="leaky", units={"V_m": "mV"}, continuous=[("I_stim", "pA")], **kw)


def test_rheobase_is_the_current_that_holds_the_membrane_at_threshold():
    assert rheobase({"C_m": 250.0, "tau_m": 10.0, "V_th": -55.0, "E_L": -70.0}) == pytest.approx(375.0)
    assert rheobase({"C_m": 250.0}) is None  # not the parameters of this kind of neuron
    assert rheobase({"C_m": 250.0, "tau_m": 10.0, "V_th": -80.0, "E_L": -70.0}) is None


def test_a_run_records_the_state_and_the_spikes_at_the_time_of_the_step_that_made_them():
    trace = simulate(model(), 0.1, 100.0, current={"name": "I_stim", "via": "port"}, drive=lambda t: 600.0)
    assert len(trace.t) == 1000 and set(trace.series) == {"V_m", "refr_t"}
    assert trace.spikes and all(0 <= s < 100 for s in trace.spikes)
    assert trace.series["V_m"][0] == -70.0


def test_a_long_run_is_thinned_to_what_a_plot_can_show():
    trace = simulate(model(), 0.01, 500.0, record=["V_m"])  # 50000 steps
    assert len(trace.t) <= 4000 and trace.t[1] - trace.t[0] > 0.01


def test_the_f_i_curve_is_zero_below_the_threshold_current_and_rises_above_it():
    cur = {"name": "I_stim", "via": "port"}
    fi = fi_curve(model(), {**DEFAULTS, "fi_points": 9, "fi_duration": 300.0}, cur, 800.0)
    assert fi["currents"][0] == 0 and fi["currents"][-1] == 800
    assert fi["rates"][0] == 0 and fi["rates"][1] == 0  # 100 pA is below the 375 pA that this neuron needs
    assert fi["rates"] == sorted(fi["rates"]) and fi["rates"][-1] > 0


def test_characterise_gives_the_three_experiments_with_defaults_worked_out_from_the_model():
    r = characterise(model(), parse_options({"fi_points": 5, "fi_duration": 200.0}))
    assert r["primary"] == "V_m" and r["threshold"] == -55.0 and r["spike_ports"] == ["spikes"]
    assert r["current"] == {"name": "I_stim", "unit": "pA", "via": "port"}
    assert [v["name"] for v in r["variables"]] == ["V_m", "refr_t"]
    [psp] = r["psp"]
    assert psp["port"] == "spikes" and psp["weight"] > 1  # the automatic weight scaled the tiny response up
    assert r["pulse"]["amplitude"] == pytest.approx(560.0)  # 1.5 x the rheobase of 375 pA
    pulse = r["pulse"]
    assert pulse["spikes"] and all(pulse["start"] <= s < pulse["stop"] + 30 for s in pulse["spikes"])
    assert r["fi"]["currents"][-1] == pytest.approx(750.0)  # 2 x the rheobase


def test_a_weight_that_is_given_is_used_as_it_is():
    r = characterise(model(), parse_options({"weight": 7.0, "fi_points": 2, "fi_duration": 50.0}))
    assert r["psp"][0]["weight"] == 7.0


def test_a_neuron_without_a_current_input_has_no_pulse_and_no_f_i_curve_and_says_why():
    class NoCurrent(Leaky):
        def __init__(self, dt):
            super().__init__(dt)
            self.B_ = SimpleNamespace()
            del self.P_.I_e

    r = characterise(Model(make=NoCurrent, name="n"), parse_options({}))
    assert r["pulse"] is None and r["fi"] is None and r["current"] is None
    assert any("current input" in n for n in r["notes"]) and r["psp"]


def test_the_parameter_i_e_is_the_current_when_there_is_no_continuous_port():
    class OnlyIe(Leaky):
        def __init__(self, dt):
            super().__init__(dt)
            self.B_ = SimpleNamespace()

    r = characterise(Model(make=OnlyIe, name="n"), parse_options({"fi_points": 2, "fi_duration": 50.0}))
    assert r["current"] == {"name": "I_e", "unit": "pA", "via": "parameter"} and r["fi"]["currents"][-1] > 0


# -- with real NESTML (slow: it generates code) -------------------------------------------------------

BROKEN = (
    "model broken:\n    state:\n        V_m mV = -70 mV\n    equations:\n        V_m' = -V_m\n"
    "    update:\n        integrate_odes()\n"
)
SYNAPSE = (
    "model my_static_synapse:\n    parameters:\n        w real = 2.0\n    input:\n        pre_spikes <- spike\n"
    "    output:\n        spike\n    onReceive(pre_spikes):\n        emit_spike(w)\n"
)


@pytest.fixture(scope="module")
def characterised():
    runner = Characteriser(sys.executable)
    options = {"fi_points": 6, "fi_duration": 200.0}
    return runner, options, runner.run(EXAMPLE.read_text(encoding="utf-8"), options)


def test_the_example_neuron_is_characterised_by_the_code_nestml_generates(characterised):
    _, _, r = characterised
    assert r["verdict"] == "ok" and r["cached"] is False
    assert r["primary"] == "V_m" and r["threshold"] == -55.0
    assert r["current"]["via"] == "port" and r["spike_ports"] == ["spikes"]
    assert {v["name"]: v["unit"] for v in r["variables"]}["V_m"] == "mV"
    [psp] = r["psp"]
    assert max(psp["series"]["V_m"]) > min(psp["series"]["V_m"])  # the spike moves the membrane potential
    assert r["pulse"]["spikes"] and all(r["pulse"]["start"] <= s for s in r["pulse"]["spikes"])
    rates = r["fi"]["rates"]
    assert rates[0] == 0 and rates[-1] > 0 and rates == sorted(rates)


def test_the_same_request_is_answered_from_the_cache_and_another_setting_is_not(characterised):
    runner, options, first = characterised
    again = runner.run(EXAMPLE.read_text(encoding="utf-8"), options)
    assert again["cached"] is True and again["fi"] == first["fi"]
    other = runner.run(EXAMPLE.read_text(encoding="utf-8"), {**options, "fi_points": 3})
    assert other["cached"] is False and len(other["fi"]["rates"]) == 3


def test_a_bad_setting_is_refused_before_any_process_starts(characterised):
    runner, *_ = characterised
    with pytest.raises(ValueError):
        runner.run("model m:\n", {"step": -1})


def test_a_model_with_a_unit_error_is_reported_as_the_models_fault():
    r = Characteriser(sys.executable).run(BROKEN)
    assert r["verdict"] == "model_errors" and r["findings"]


def test_a_synapse_cannot_be_simulated_alone():
    r = Characteriser(sys.executable).run(SYNAPSE)
    assert r["verdict"] == "cannot_simulate" and r["detail"]
