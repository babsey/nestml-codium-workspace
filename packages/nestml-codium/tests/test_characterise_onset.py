"""The current at which a neuron starts to fire: confirmed when the formula is right, found by runs when it is not."""

from characterise_support import Leaky, model
from nestml_codium.model.characterise.experiments import Model, simulate
from nestml_codium.model.characterise.onset import find_onset
from nestml_codium.model.characterise.options import parse_options
from nestml_codium.model.characterise.suite import characterise

CURRENT = {"name": "I_stim", "unit": "pA", "via": "port"}


class Adapting(Leaky):
    """Fires only from 500 pA (a current of 100 pA is taken away) where the formula says 375."""

    def step(self, t, dt):
        i = getattr(self.B_, "I_stim", 0.0) - 125.0
        self.S_.V_m += dt * (-(self.S_.V_m - self.P_.E_L) / self.P_.tau_m + i / self.P_.C_m)
        if self.S_.V_m >= self.P_.V_th:
            self.S_.V_m = self.P_.V_reset
            self.emit_spike(t)


class Never(Leaky):
    def step(self, t, dt):
        pass  # no current makes it fire


class Restless(Leaky):
    """Fires with no current at all."""

    def __init__(self, dt):
        super().__init__(dt)
        self.P_.V_th = -80.0  # below the resting potential


def test_a_formula_that_is_right_is_confirmed_by_two_runs():
    found = find_onset(model(), 0.1, CURRENT, 375.0)
    assert found == {"value": 375.0, "how": "confirmed"}


def test_a_formula_that_is_wrong_is_replaced_by_a_search():
    found = find_onset(Model(make=Adapting, name="a", continuous=[("I_stim", "pA")]), 0.1, CURRENT, 375.0)
    assert found["how"] == "measured" and 500 <= found["value"] <= 501


def test_without_a_guess_it_looks_upwards_and_then_narrows_down():
    found = find_onset(model(), 0.1, CURRENT, None)
    assert found["how"] == "measured" and 375 <= found["value"] <= 376


def test_a_neuron_that_does_not_fire_with_any_current_has_no_onset_and_the_f_i_curve_says_so():
    never = Model(make=Never, name="never", continuous=[("I_stim", "pA")])
    assert find_onset(never, 0.1, CURRENT, 375.0) is None
    r = characterise(never, parse_options({"fi_points": 3, "fi_duration": 50.0}), ["fi"])
    assert r["fi"]["fine"] is None and r["fi"]["no_onset"] is True


def test_a_neuron_that_fires_by_itself_has_no_current_at_which_it_starts():
    assert find_onset(Model(make=Restless, name="r", continuous=[("I_stim", "pA")]), 0.1, CURRENT, 375.0) is None


def test_the_pulse_and_the_curve_follow_the_measured_onset():
    adapting = Model(make=Adapting, name="a", continuous=[("I_stim", "pA")])
    r = characterise(adapting, parse_options({"fi_points": 3, "fi_duration": 50.0}), ["pulse", "fi"])
    assert 740 <= r["pulse"]["amplitude"] <= 760  # 1.5 times the onset (about 500), not of the formula (375)
    assert 500 <= r["fi"]["fine"]["onset"] <= 501 and r["fi"]["currents"][-1] > 990


def test_a_run_can_stop_at_the_first_spike():
    neuron = model()
    whole = simulate(neuron, 0.1, 200.0, current=CURRENT, drive=lambda t: 600.0, record=[])
    early = simulate(neuron, 0.1, 200.0, current=CURRENT, drive=lambda t: 600.0, record=[], until_spike=True)
    assert len(whole.spikes) > 1 and early.spikes == whole.spikes[:1]
