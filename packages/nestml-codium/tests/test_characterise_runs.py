"""The characterisation with real NESTML, and the stored results."""

import sys

import pytest
from characterise_support import EXAMPLE, SYNAPSE, VERSION
from nestml_codium.model.characterise.runner import Characteriser
from nestml_codium.model.characterise.store import ResultStore, result_key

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

    def boom(model, options, parts=None, resume=None, panels=None):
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
    again = Characteriser("/nonexistent/python", nestml=VERSION, store=ResultStore(tmp_path))
    found = again.stored(code, options)
    assert found is not None and found["cached"] is True and found["fi"] == first["fi"]
    assert again.run(code, options)["pulse"] == first["pulse"]


def test_nothing_is_stored_for_a_text_that_was_not_run_and_a_look_never_starts_a_run(tmp_path):
    runner = Characteriser("/nonexistent/python", nestml=VERSION, store=ResultStore(tmp_path))
    assert runner.stored("model m:\n", {}) is None
    assert runner.stored(EXAMPLE.read_text(encoding="utf-8"), {"fi_points": 7}) is None
    with pytest.raises(ValueError):
        runner.stored("model m:\n", {"step": -1})  # the settings are checked here too


def test_a_failed_run_is_not_stored(tmp_path):
    runner = Characteriser("/nonexistent/python", nestml=VERSION, store=ResultStore(tmp_path))
    assert runner.run("model m:\n", {})["verdict"] == "internal"  # it could not even start
    assert ResultStore(tmp_path).count() == 0


# -- the fine steps after the current at which the neuron starts to fire ---------------------------------
