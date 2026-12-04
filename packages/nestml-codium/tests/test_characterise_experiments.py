"""The characterisation: settings and the experiments on a fake neuron."""

from types import SimpleNamespace

import pytest

# -- the settings --------------------------------------------------------------------------------------
from characterise_support import Leaky, model
from nestml_codium.model.characterise.experiments import Model, fi_curve, rheobase, simulate
from nestml_codium.model.characterise.options import DEFAULTS, SCREEN_KEYS, parse_options
from nestml_codium.model.characterise.suite import characterise


def test_defaults_are_used_when_nothing_is_given():
    only_panel = [{key: DEFAULTS[key] for key in SCREEN_KEYS}]  # the screen_* settings are the one panel of the screen
    assert parse_options(None) == {**DEFAULTS, "screens": only_panel} == parse_options({})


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


def test_rheobase_is_the_current_that_holds_the_membrane_at_threshold():
    assert rheobase({"C_m": 250.0, "tau_m": 10.0, "V_th": -55.0, "E_L": -70.0}) == pytest.approx(375.0)
    assert rheobase({"C_m": 250.0}) is None  # not the parameters of this kind of neuron
    assert rheobase({"C_m": 250.0, "tau_m": 10.0, "V_th": -80.0, "E_L": -70.0}) is None


def test_rheobase_of_a_conductance_neuron_uses_the_leak_conductance():
    assert rheobase({"g_L": 16.6667, "V_th": -55.0, "E_L": -70.0}) == pytest.approx(250.0, rel=1e-3)
    assert rheobase({"g_L": 10.0, "C_m": 250.0, "tau_m": 10.0, "V_th": -55.0, "E_L": -70.0}) == pytest.approx(150.0)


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
    fi = fi_curve(
        model(),
        {**DEFAULTS, "fi_points": 9, "fi_duration": 300.0, "sweep_points": 3, "sweep_duration": 100.0},
        cur,
        800.0,
    )
    assert fi["currents"][0] == 0 and fi["currents"][-1] == 800
    assert fi["rates"][0] == 0 and fi["rates"][1] == 0  # 100 pA is below the 375 pA that this neuron needs
    assert fi["rates"] == sorted(fi["rates"]) and fi["rates"][-1] > 0


def test_characterise_gives_the_three_experiments_with_defaults_worked_out_from_the_model():
    r = characterise(
        model(), parse_options({"fi_points": 5, "fi_duration": 200.0, "sweep_points": 3, "sweep_duration": 100.0})
    )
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
    r = characterise(
        model(),
        parse_options({"weight": 7.0, "fi_points": 2, "fi_duration": 50.0, "sweep_points": 3, "sweep_duration": 100.0}),
    )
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

    r = characterise(
        Model(make=OnlyIe, name="n"),
        parse_options({"fi_points": 2, "fi_duration": 50.0, "sweep_points": 3, "sweep_duration": 100.0}),
    )
    assert r["current"] == {"name": "I_e", "unit": "pA", "via": "parameter"} and r["fi"]["currents"][-1] > 0


class SolverArray(Leaky):
    """The surface of a model that NESTML solves numerically: the state is an array in S_, read through getters."""

    def __init__(self, dt):
        super().__init__(dt)
        self._ode = {"V_m": -70.0, "refr_t": 0.0, "g_exc__X__spikes": 0.0}  # the last one is the solver's own
        self.S_ = SimpleNamespace(ode_state_variable_name_to_index={"V_m": 0, "refr_t": 1, "g_exc__X__spikes": 2})
        self.V_ = SimpleNamespace(unit_psg=1.0)

    def get_V_m(self):
        return self._ode["V_m"]

    def get_refr_t(self):
        return self._ode["refr_t"]

    def get_g_exc__X__spikes(self):
        return self._ode["g_exc__X__spikes"]

    def get_unit_psg(self):
        return 1.0

    def get_C_m(self):
        return self.P_.C_m

    def step(self, t, dt):
        self._ode["V_m"] += dt * (-(self._ode["V_m"] - self.P_.E_L) / self.P_.tau_m + self.B_.I_stim / self.P_.C_m)
        self._ode["V_m"] += self.jump
        self.jump = 0.0
        if self._ode["V_m"] >= self.P_.V_th:
            self._ode["V_m"] = self.P_.V_reset
            self.emit_spike(t)


def test_state_kept_in_the_solvers_array_is_found_through_the_getters_without_the_solvers_own_variables():
    """The bug: a conductance-based neuron has no attributes in S_, so 'the model has no state variable to record'."""
    model = Model(make=SolverArray, name="cond", continuous=[("I_stim", "pA")])
    r = characterise(model, parse_options({"fi_points": 3}))
    assert [v["name"] for v in r["variables"]] == ["V_m", "refr_t"]  # not g_exc__X__spikes, not the parameters
    assert r["psp"][0]["series"]["V_m"] and r["pulse"]["spikes"]


class Mixed(SolverArray):
    """Both kinds at once, as in the Hodgkin-Huxley models: V_m_old is an attribute, V_m and a gate are in the array."""

    def __init__(self, dt):
        super().__init__(dt)
        self._ode["gate_h"] = 0.5
        self.S_.ode_state_variable_name_to_index["gate_h"] = 3
        self.S_.V_m_old = -70.0
        self.S_.g_exc__d = 1.0  # a derivative the solver adds: not a variable of the model

    def get_gate_h(self):
        return self._ode["gate_h"]

    def get_V_m_old(self):
        return self.S_.V_m_old


def test_a_model_with_state_in_both_places_lists_all_of_it_in_the_order_of_the_code_and_not_the_solvers_own():
    from nestml_codium.model.characterise.experiments import state_names

    names = state_names(Mixed(0.1))
    assert names[:2] == ["V_m", "refr_t"] and set(names) == {"V_m", "refr_t", "gate_h", "V_m_old"}
    r = characterise(Model(make=Mixed, name="hh", continuous=[("I_stim", "pA")]), parse_options({"fi_points": 2}))
    assert r["primary"] == "V_m"  # not V_m_old, the first attribute


# -- with real NESTML (slow: it generates code)  -------------------------------------------------------
