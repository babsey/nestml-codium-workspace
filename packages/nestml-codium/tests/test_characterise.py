"""The characterisation: settings, the experiments (on a fake neuron), and the whole path with real NESTML."""

import sys
from pathlib import Path
from types import SimpleNamespace

import pytest
from nestml_codium.model.characterise.events import fresh, merge
from nestml_codium.model.characterise.experiments import Model, fi_curve, rheobase, simulate
from nestml_codium.model.characterise.options import DEFAULTS, PARTS, parse_options, parse_parts, part_options
from nestml_codium.model.characterise.runner import Characteriser
from nestml_codium.model.characterise.store import ResultStore, result_key
from nestml_codium.model.characterise.suite import characterise, characterise_events
from nestml_codium.model.characterise.train import (
    auto_weight,
    poisson_times,
    sweep_plan,
    sweep_points,
    train_response,
    unit_area,
)

EXAMPLE = Path(__file__).parents[3] / "examples" / "iaf_psc_delta.nestml"
posix_only = pytest.mark.skipif(sys.platform == "win32", reason="the fake interpreters are shell scripts")


def fake_python(tmp_path, body):
    """An 'interpreter' that is a shell script: stands in for the real worker to test timeouts and crashes."""
    path = tmp_path / "fake-python"
    path.write_text(f"#!/bin/sh\n{body}\n")
    path.chmod(0o755)
    return str(path)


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

BROKEN = (
    "model broken:\n    state:\n        V_m mV = -70 mV\n    equations:\n        V_m' = -V_m\n"
    "    update:\n        integrate_odes()\n"
)
# a conductance-based neuron: the synaptic kernels make NESTML solve it numerically, with the state in an array
COND = """model cond_neuron:
    state:
        V_m mV = E_L
        refr_t ms = 0 ms
    equations:
        kernel g_exc = (e / tau_syn_exc) * t * exp(-t / tau_syn_exc)
        inline I_syn_exc pA = unit_psg * convolve(g_exc, exc_spikes) * (V_m - E_exc)
        inline I_leak pA = g_L * (V_m - E_L)
        V_m' = (-I_leak - I_syn_exc + I_e + I_stim) / C_m
        refr_t' = -1
    parameters:
        C_m pF = 250 pF
        g_L nS = 16.6667 nS
        E_L mV = -70 mV
        refr_T ms = 2 ms
        V_th mV = -55 mV
        V_reset mV = -60 mV
        E_exc mV = 0 mV
        tau_syn_exc ms = 0.2 ms
        I_e pA = 0 pA
    internals:
        unit_psg nS = 1 nS
    input:
        exc_spikes <- excitatory spike
        I_stim pA <- continuous
    output:
        spike
    update:
        if refr_t > 0 ms:
            integrate_odes(refr_t)
        else:
            integrate_odes(V_m)
    onCondition(refr_t <= 0 ms and V_m >= V_th):
        refr_t = refr_T
        V_m = V_reset
        emit_spike()
"""
SYNAPSE = (
    "model my_static_synapse:\n    parameters:\n        w real = 2.0\n    input:\n        pre_spikes <- spike\n"
    "    output:\n        spike\n    onReceive(pre_spikes):\n        emit_spike(w)\n"
)


@pytest.fixture(scope="module")
def characterised():
    runner = Characteriser(sys.executable)
    options = {"fi_points": 6, "fi_duration": 200.0, "sweep_points": 3, "sweep_duration": 100.0}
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
    [train] = r["train"]  # a Poisson train at 200 Hz on the spike port, for 500 ms
    assert train["port"] == "spikes" and train["rate"] == 200.0 and train["weight"] > 0
    assert 60 < len(train["inputs"]) < 140 and train["inputs"] == sorted(train["inputs"])  # about 100 spikes
    assert train["spikes"] and len(train["series"]["V_m"]) == len(train["t"])  # the train makes the neuron fire


def test_the_same_request_is_answered_from_the_cache_and_another_setting_is_not(characterised):
    runner, options, first = characterised
    again = runner.run(EXAMPLE.read_text(encoding="utf-8"), options)
    assert again["cached"] is True and again["fi"] == first["fi"]
    other = runner.run(EXAMPLE.read_text(encoding="utf-8"), {**options, "fi_points": 3})
    assert other["cached"] is False and len(other["fi"]["rates"]) == len(other["fi"]["currents"]) != len(
        first["fi"]["rates"]
    )


def test_a_bad_setting_is_refused_before_any_process_starts(characterised):
    runner, *_ = characterised
    with pytest.raises(ValueError):
        runner.run("model m:\n", {"step": -1})


def test_a_model_with_a_unit_error_is_reported_as_the_models_fault():
    r = Characteriser(sys.executable).run(BROKEN)
    assert r["verdict"] == "model_errors" and r["findings"]


def test_a_conductance_based_neuron_is_characterised_too():
    r = Characteriser(sys.executable).run(
        COND, {"fi_points": 4, "fi_duration": 200.0, "sweep_points": 3, "sweep_duration": 100.0}
    )
    assert r["verdict"] == "ok", r["detail"]
    assert [v["name"] for v in r["variables"]] == ["V_m", "refr_t"]  # the solver's g_exc__X__exc_spikes is not shown
    assert {v["name"]: v["unit"] for v in r["variables"]}["V_m"] == "mV"
    assert r["pulse"]["amplitude"] == pytest.approx(380.0)  # 1.5 x (V_th - E_L) * g_L = 375, to two digits
    assert r["pulse"]["spikes"] and r["fi"]["rates"][-1] > 0


def test_generated_code_that_fails_to_run_is_reported_as_one_the_target_cannot_handle(monkeypatch):
    """The Python target sometimes emits code that misses a function (`ln`, `random_normal`): not an internal error."""
    from nestml_codium.model.characterise import worker

    def boom(model, options, parts=None):
        raise NameError("name 'ln' is not defined")
        yield  # a generator, as the real one is

    monkeypatch.setattr(worker, "characterise_events", boom)
    r = worker.characterisation(EXAMPLE.read_text(encoding="utf-8"), {})
    assert r["verdict"] == "cannot_simulate"
    assert r["detail"] == "the generated code failed: NameError: name 'ln' is not defined"


def test_a_synapse_cannot_be_simulated_alone():
    r = Characteriser(sys.executable).run(SYNAPSE)
    assert r["verdict"] == "cannot_simulate" and r["detail"]


# -- the results as files -------------------------------------------------------------------------------


def test_a_stored_result_comes_back_as_it_went_in(tmp_path):
    store = ResultStore(tmp_path / "runs")
    key = result_key("model m:\n", {"step": 0.1})
    assert store.get(key) is None
    store.put(key, {"verdict": "ok", "psp": [1, 2, 3]})
    assert store.get(key) == {"verdict": "ok", "psp": [1, 2, 3]}
    assert [p.name for p in (tmp_path / "runs").iterdir()] == [f"{key}.json"]  # no half-written file is left


def test_the_key_depends_on_the_text_and_on_every_setting_and_is_never_a_path(tmp_path):
    assert result_key("a", {"step": 0.1}) != result_key("b", {"step": 0.1})
    assert result_key("a", {"step": 0.1}) != result_key("a", {"step": 0.2})
    assert result_key("a", {"x": 1, "y": 2}) == result_key("a", {"y": 2, "x": 1})
    assert ResultStore(tmp_path).get("../../etc/passwd") is None  # nothing outside the folder is ever read
    with pytest.raises(ValueError):
        ResultStore(tmp_path).put("x" * 64, {})


def test_a_file_that_does_not_parse_is_ignored_not_an_error(tmp_path):
    store = ResultStore(tmp_path)
    key = result_key("a", {})
    (tmp_path / f"{key}.json").write_text("{not json", encoding="utf-8")
    assert store.get(key) is None
    (tmp_path / f"{key}.json").write_text("[1, 2]", encoding="utf-8")  # JSON, but not a result
    assert store.get(key) is None


def test_the_oldest_files_are_removed_when_there_are_too_many(tmp_path):
    import os

    store = ResultStore(tmp_path, limit=3)
    keys = [result_key(str(i), {}) for i in range(5)]
    for i, key in enumerate(keys):
        store.put(key, {"verdict": "ok", "i": i})
        os.utime(tmp_path / f"{key}.json", (1000 + i, 1000 + i))  # a clear order, whatever the clock resolution
    store.put(result_key("last", {}), {"verdict": "ok"})
    assert store.count() == 3
    assert store.get(keys[0]) is None and store.get(keys[1]) is None


def test_a_result_that_cannot_be_written_does_not_fail_the_run(tmp_path):
    blocker = tmp_path / "file"
    blocker.write_text("x", encoding="utf-8")
    ResultStore(blocker / "runs").put(result_key("a", {}), {"verdict": "ok"})  # a folder cannot be made inside a file


def test_a_result_is_kept_in_a_file_and_found_again_by_another_server_without_running_anything(tmp_path):
    code = EXAMPLE.read_text(encoding="utf-8")
    options = {"fi_points": 3, "fi_duration": 100.0, "sweep_points": 3, "sweep_duration": 100.0}
    first = Characteriser(sys.executable, store=ResultStore(tmp_path)).run(code, options)
    assert first["verdict"] == "ok" and first["cached"] is False
    # a new server: no memory of it, and no Python to run anything with, so only the file can answer
    again = Characteriser("/nonexistent/python", store=ResultStore(tmp_path))
    found = again.stored(code, options)
    assert found is not None and found["cached"] is True and found["fi"] == first["fi"]
    assert again.run(code, options)["pulse"] == first["pulse"]


def test_nothing_is_stored_for_a_text_that_was_not_run_and_a_look_never_starts_a_run(tmp_path):
    runner = Characteriser("/nonexistent/python", store=ResultStore(tmp_path))
    assert runner.stored("model m:\n", {}) is None
    assert runner.stored(EXAMPLE.read_text(encoding="utf-8"), {"fi_points": 7}) is None
    with pytest.raises(ValueError):
        runner.stored("model m:\n", {"step": -1})  # the settings are checked here too


def test_a_failed_run_is_not_stored(tmp_path):
    runner = Characteriser("/nonexistent/python", store=ResultStore(tmp_path))
    assert runner.run("model m:\n", {})["verdict"] == "internal"  # it could not even start
    assert ResultStore(tmp_path).count() == 0


# -- the fine steps after the current at which the neuron starts to fire ---------------------------------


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


def test_without_a_known_current_of_onset_there_is_no_fine_segment_and_a_note_says_so():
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
    assert r["fi"]["fine"] is None and any("fine steps" in n for n in r["notes"])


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
    assert parts[2:4] == ["psp", "train"]  # the quick figures first
    assert parts[4] == "sweep_plan"  # then the rate sweep, a point for each input rate and spike port
    pulse = parts.index("pulse")
    assert set(parts[5:pulse]) == {"sweep_point"}
    assert len(parts[5:pulse]) == len(events[4]["data"]["ports"][0]["rates"])
    swept = parts.index("fi_plan")
    assert pulse == swept - 1  # the pulse, then the f-I curve last, a point at a time
    assert set(parts[swept + 1 :]) == {"fi_point"}
    plan = events[swept]["data"]
    assert len(parts[swept + 1 :]) == len(plan["currents"]) and plan["fine"]["currents"] == [374.0, 375.0, 376.0]
    assert [e["data"]["current"] for e in events[swept + 1 :]] == plan["currents"]  # a point for each current, in order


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
    assert parts[:5] == ["meta", "notes", "psp", "train", "sweep_plan"]  # a sweep needs no current: only spike input
    assert "pulse" not in parts and "fi_plan" not in parts


@pytest.fixture(scope="module")
def streamed():
    runner = Characteriser(sys.executable)
    code = EXAMPLE.read_text(encoding="utf-8")
    options = {"fi_points": 3, "fi_duration": 100.0, "sweep_points": 3, "sweep_duration": 100.0}
    return runner, code, options, list(runner.stream(code, options))


def test_the_real_worker_tells_what_it_is_doing_and_sends_the_quick_figures_before_the_f_i_curve(streamed):
    _, _, _, events = streamed
    parts = [e["part"] for e in events]
    assert parts[:5] == ["stage", "stage", "verdict", "meta", "notes"] and [e["data"] for e in events[:2]] == [
        "generating",
        "simulating",
    ]
    assert parts.index("psp") < parts.index("train") < parts.index("sweep_plan") < parts.index("pulse")
    assert parts.index("sweep_point") < parts.index("pulse") < parts.index("fi_plan") < parts.index("fi_point")
    assert parts[-1] == "meta"
    assert events[-1]["data"]["cached"] is False


def test_a_finished_stream_is_kept_part_by_part_and_the_next_one_is_served_without_a_worker(streamed):
    runner, code, options, events = streamed
    runner._python = "/nonexistent/python"  # nothing can be run: only what was kept can answer
    try:
        again = list(runner.stream(code, options))
    finally:
        runner._python = sys.executable
    parts = [e["part"] for e in again]
    assert "stage" not in parts and parts[:3] == ["verdict", "meta", "notes"]
    assert parts[-1] == "meta" and again[-1]["data"]["cached"] is True
    before, after = fresh(), fresh()
    for event in events:
        merge(before, event)
    for event in again:
        merge(after, event)
    for part in ("psp", "train", "sweep", "pulse", "fi", "notes", "variables", "primary"):
        assert after[part] == before[part], part


def test_closing_the_stream_stops_the_worker_and_keeps_nothing(tmp_path):
    runner = Characteriser(sys.executable, store=ResultStore(tmp_path))
    code = EXAMPLE.read_text(encoding="utf-8")
    options = {
        "fi_points": 41,
        "fi_duration": 2000.0,
        "sweep_points": 3,
        "sweep_duration": 100.0,
        "fi_fine_before": 0,
        "fi_fine_after": 0,
    }
    stream = runner.stream(code, options)
    for event in stream:
        if event["part"] == "fi_point":
            break  # the first point of a long curve is in: nobody wants the rest
    stream.close()
    assert runner._run_lock.acquire(blocking=False), "the run must be over (the lock free) once the stream is closed"
    runner._run_lock.release()
    # what was finished is kept (the facts, the quick figures); the curve that was not is not: no whole result
    assert runner.stored(code, options) is None
    kept = ResultStore(tmp_path).count()
    assert kept >= 4 and kept < 7  # meta, psp, train, sweep and pulse are kept: not the f-I curve and not a verdict


@posix_only
def test_a_worker_that_takes_too_long_is_stopped_and_the_stream_says_so(tmp_path):
    runner = Characteriser(fake_python(tmp_path, "sleep 30"), timeout=0.5)
    events = list(runner.stream("model m:\n"))
    assert [e["data"]["verdict"] for e in events if e["part"] == "verdict"] == ["timeout"]
    assert runner.run("model m:\n")["verdict"] == "timeout"


@posix_only
def test_a_worker_that_dies_says_why_after_the_parts_it_sent(tmp_path):
    body = 'echo \'{"part":"stage","data":"generating"}\'; echo "boom" >&2; exit 3'
    events = list(Characteriser(fake_python(tmp_path, body)).stream("model m:\n"))
    assert events[0] == {"part": "stage", "data": "generating"}
    assert events[1]["data"] == {"verdict": "internal", "detail": "boom", "findings": []}
    assert events[1]["part"] == "verdict"


@posix_only
def test_lines_that_are_not_events_are_ignored(tmp_path):
    body = 'echo "some log"; echo \'{"part":"notes","data":["a"]}\''
    result = Characteriser(fake_python(tmp_path, body)).run("model m:\n")
    assert result["notes"] == ["a"]


# -- cancelling a run: the worker is killed, wherever the stream is waiting ----------------------------------


def _drain_in_thread(stream):
    import threading

    seen = []
    thread = threading.Thread(target=lambda: seen.extend(stream), daemon=True)
    thread.start()
    return thread, seen


@posix_only
def test_cancelling_a_run_from_another_thread_kills_the_worker_and_ends_the_stream_at_once(tmp_path):
    import time

    runner = Characteriser(
        fake_python(tmp_path, 'echo \'{"part":"stage","data":"generating"}\'; sleep 60'), timeout=100
    )
    stream = runner.stream("model m:\n")
    thread, seen = _drain_in_thread(stream)  # blocked on the worker's output, as a server thread would be
    deadline = time.monotonic() + 5
    while not seen and time.monotonic() < deadline:
        time.sleep(0.02)
    assert seen == [{"part": "stage", "data": "generating"}]
    began = time.monotonic()
    stream.cancel()
    thread.join(5)
    assert not thread.is_alive() and time.monotonic() - began < 3  # not the 60 s of the worker
    assert runner._run_lock.acquire(blocking=False)  # the next run is not kept waiting
    runner._run_lock.release()
    assert runner.stored("model m:\n") is None  # a run that did not finish is not kept


@posix_only
def test_a_run_that_waits_behind_another_can_be_cancelled_while_it_waits(tmp_path):
    import time

    runner = Characteriser(fake_python(tmp_path, "sleep 60"), timeout=100)
    first = runner.stream("model a:\n")
    thread_a, _ = _drain_in_thread(first)
    time.sleep(0.5)  # the first holds the lock
    second = runner.stream("model b:\n")
    thread_b, seen_b = _drain_in_thread(second)
    time.sleep(0.5)
    began = time.monotonic()
    second.cancel()
    thread_b.join(5)
    assert not thread_b.is_alive() and time.monotonic() - began < 3 and seen_b == []  # it never started
    assert thread_a.is_alive()  # the first one runs on
    first.cancel()
    thread_a.join(5)
    assert not thread_a.is_alive()


def test_a_run_that_is_cancelled_before_it_starts_starts_nothing(tmp_path):
    runner = Characteriser("/nonexistent/python", store=ResultStore(tmp_path))
    stream = runner.stream("model m:\n")
    stream.cancel()
    assert list(stream) == []


# -- the rate sweep: output rate against input rate ---------------------------------------------------------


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
    assert any("inhibitory port inh is not in the rate sweep" in n for n in notes)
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
    assert any("inhibitory port inh_spikes" in n for n in r["notes"])


# -- one part at a time: changing a setting makes again only the parts that depend on it ----------------------


def test_the_parts_to_make_are_checked_and_come_in_the_order_they_are_made():
    assert parse_parts(None) == PARTS
    assert parse_parts(["fi", "psp"]) == ["psp", "fi"]
    assert parse_parts([]) == []
    for bad in ("fi", ["nope"], [1], {"fi": 1}):
        with pytest.raises(ValueError):
            parse_parts(bad)


def test_each_part_depends_on_its_own_settings_and_the_step_and_the_sweep_on_the_train_too():
    base = parse_options({})
    keys = {p: part_options(p, base).keys() for p in [*PARTS, "meta"]}
    assert set(keys["meta"]) == {"step"} and "step" in keys["fi"] and "step" in keys["psp"]
    assert "fi_max" in keys["fi"] and "fi_max" not in keys["pulse"] and "pulse_start" not in keys["fi"]
    assert {"train_rate", "train_weight", "train_seed"} <= set(
        keys["sweep"]
    )  # the weight and the seeds are the train's
    assert "train_duration" not in keys["sweep"] and "train_duration" in keys["train"]
    assert set(keys["psp"]) == {"step", "weight"}


def test_events_of_a_kept_part_make_the_part_again_as_it_was(tmp_path):
    from nestml_codium.model.characterise.events import events_of

    opts = parse_options({"fi_points": 3, "fi_duration": 50.0, "sweep_points": 3, "sweep_duration": 100.0})
    result = characterise(model(), opts)
    for part in ("psp", "train", "sweep", "pulse", "fi"):
        again = fresh()
        for event in events_of(part, result[part]):
            merge(again, event)
        assert again[part] == result[part], part


class Counting:
    """The runner with its worker counted: which parts each call of the worker was asked to make."""

    def __init__(self, runner):
        self.calls: list[list[str]] = []
        original = runner._events

        def counted(code, options, parts, state, retried=False):
            self.calls.append(list(parts))
            return original(code, options, parts, state, retried)

        runner._events = counted


@pytest.fixture(scope="module")
def parts_runner(tmp_path_factory):
    root = tmp_path_factory.mktemp("parts")
    runner = Characteriser(sys.executable, store=ResultStore(root / "runs"), generated=root / "generated")
    return runner, Counting(runner), EXAMPLE.read_text(encoding="utf-8")


QUICK = {"fi_points": 3, "fi_duration": 50.0, "sweep_points": 3, "sweep_duration": 100.0, "train_duration": 100.0}


def test_a_run_of_one_part_makes_that_part_only_and_the_others_are_served_as_they_were(parts_runner):
    runner, counted, code = parts_runner
    first = runner.run(code, QUICK)
    assert counted.calls[-1] == PARTS and first["fi"]["rates"][-1] is not None
    events = list(runner.stream(code, {**QUICK, "fi_points": 4}, ["fi"]))
    assert counted.calls[-1] == ["fi"]  # only the curve was made again
    parts = [e["part"] for e in events]
    assert "fi_plan" in parts and "fi_point" in parts
    assert not {"psp", "train", "sweep_plan", "pulse"} & set(parts)  # the others were not asked for
    assert parts[:3] == ["verdict", "meta", "notes"]  # the facts were served at once, from what was kept
    assert len(next(e["data"] for e in events if e["part"] == "fi_plan")["currents"]) > 3


def test_asking_for_all_after_one_setting_changed_makes_only_what_depends_on_it(parts_runner):
    runner, counted, code = parts_runner
    before = len(counted.calls)
    result = runner.run(code, {**QUICK, "pulse_amplitude": 400.0})  # all the parts, one setting changed
    assert counted.calls[before:] == [["pulse"]]  # the pulse only: the others are kept
    assert result["pulse"]["amplitude"] == 400.0 and result["psp"] and result["fi"]["rates"][-1] is not None


def test_a_train_setting_makes_the_train_and_the_sweep_and_the_train_length_the_train_only(parts_runner):
    runner, counted, code = parts_runner
    before = len(counted.calls)
    runner.run(code, {**QUICK, "train_duration": 150.0})  # the sweep does not depend on it
    runner.run(code, {**QUICK, "train_rate": 150.0})  # the sweep takes the weights and the top rate of the train
    assert counted.calls[before:] == [["train"], ["train", "sweep"]]


def test_a_part_that_was_made_is_found_again_by_a_new_server_from_the_files(parts_runner, tmp_path):
    runner, _, code = parts_runner
    runner.run(code, {**QUICK, "pulse_amplitude": 400.0})  # made here, so that this test stands on its own
    store = runner._store
    again = Characteriser("/nonexistent/python", store=store, generated=None)  # no memory, no Python: only the files
    stored = again.stored(code, {**QUICK, "pulse_amplitude": 400.0})
    assert stored is not None and stored["cached"] is True and stored["pulse"]["amplitude"] == 400.0
    assert again.stored(code, {**QUICK, "pulse_amplitude": 123.0}) is None  # this one was never made


def test_the_generated_code_is_kept_so_that_a_run_of_one_part_does_not_wait_for_nestml(parts_runner):
    runner, _, code = parts_runner
    assert (runner._cache_dir(code) / "characterise_out").is_dir() and (runner._cache_dir(code) / "info.json").is_file()
    stages = [e["data"] for e in runner.stream(code, {**QUICK, "fi_points": 5}, ["fi"]) if e["part"] == "stage"]
    assert stages == ["simulating"]  # no "generating": the code was there


def test_only_the_generated_code_of_the_models_used_last_is_kept(tmp_path):
    runner = Characteriser(sys.executable, generated=tmp_path / "generated")
    for i in range(10):
        (tmp_path / "generated" / f"{i:02d}" / "x").mkdir(parents=True)
    runner._prune_generated()
    assert len(list((tmp_path / "generated").iterdir())) == 8


def test_a_model_that_cannot_be_simulated_is_said_so_again_without_a_worker(tmp_path):
    runner = Characteriser(sys.executable, store=ResultStore(tmp_path / "runs"), generated=tmp_path / "generated")
    first = runner.run(SYNAPSE, QUICK)
    assert first["verdict"] == "cannot_simulate"
    runner._python = "/nonexistent/python"
    again = runner.run(SYNAPSE, {**QUICK, "fi_points": 7})  # any settings: the verdict is of the model
    assert again["verdict"] == "cannot_simulate" and again["detail"] == first["detail"]


def test_every_setting_belongs_to_some_part_or_a_change_of_it_would_not_make_anything_again():
    from nestml_codium.model.characterise.options import PART_KEYS

    used = {key for keys in PART_KEYS.values() for key in keys}
    assert set(DEFAULTS) <= used, sorted(set(DEFAULTS) - used)
    assert all(key in DEFAULTS for keys in PART_KEYS.values() for key in keys)  # and no key that is not a setting


# -- only the parts asked for: a figure that is closed is not made, and is not needed to say a result is kept -----


def test_a_result_is_kept_for_the_parts_asked_for_even_when_the_others_were_never_made(tmp_path):
    runner = Characteriser(sys.executable, store=ResultStore(tmp_path / "runs"), generated=tmp_path / "generated")
    code = EXAMPLE.read_text(encoding="utf-8")
    runner.run(code, QUICK, ["psp", "pulse"])  # only these two were made
    again = Characteriser("/nonexistent/python", store=runner._store)
    assert again.stored(code, QUICK) is None  # not all the parts: the train was never made
    assert again.stored(code, QUICK, ["fi"]) is None
    some = again.stored(code, QUICK, ["psp", "pulse"])
    assert some is not None and some["psp"] and some["pulse"]["spikes"]
    assert some["train"] == [] and some["fi"] is None  # the parts that were not asked for are not there
    with pytest.raises(ValueError):
        again.stored(code, QUICK, ["nope"])


def test_the_stored_route_takes_the_parts_too(tmp_path):
    from nestml_codium.wiring import build_parts

    parts = build_parts(tmp_path)
    seen = []
    parts.core.characterise.stored = lambda code, options=None, wanted=None: seen.append(wanted) or None
    assert parts.core.characterisation_stored("model m:\n", {}, ["fi"]) is None
    assert parts.core.characterisation_stored("model m:\n", {}) is None
    assert seen == [["fi"], None]
