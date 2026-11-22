"""Run the iaf_psc_delta example as a neuron: NESTML generates Python code from it, and we simulate that.

"Validates cleanly" is not "behaves correctly": the first version of this example parsed without any error while a
weight-1 spike moved V_m by 1e-6 mV (instead of 1 mV) and the refractory timer ran 1000x too fast. These tests
check the physics instead of the syntax. They use NESTML's pure-Python target, so no NEST and no compiler.
"""

import importlib
import math
import shutil
import sys
from importlib.metadata import version
from pathlib import Path

import pytest

EXAMPLE = Path(__file__).parents[3] / "examples" / "iaf_psc_delta.nestml"
H = 0.1  # simulation step in ms; the neuron's defaults are tau_m 10 ms, E_L -70, V_th -55, V_reset -70, refr_T 2 ms
E_L, V_TH, TAU_M, REFR_T = -70.0, -55.0, 10.0, 2.0


@pytest.fixture(scope="module")
def neuron_class(tmp_path_factory):
    """Generate the Python code for the example once and return the neuron class."""
    generate = pytest.importorskip("pynestml.frontend.pynestml_frontend").generate_python_standalone_target
    if int(version("NESTML").split(".")[0]) < 9:
        # NESTML 8 wants `refr_t' = -1000 ms / s` and rejects the 9.x form `refr_t' = -1` that the example uses
        # ("ODE definition ... has inconsistent units"), so it generates no code. In 9.x the 8.x form is 1000x too fast.
        pytest.skip(f"the example is written for NESTML 9.x; NESTML {version('NESTML')} generates no code for it")
    source = tmp_path_factory.mktemp("sim_in")
    shutil.copy(EXAMPLE, source / EXAMPLE.name)
    out = tmp_path_factory.mktemp("sim_out")  # its name becomes the package name: the generated code imports itself
    generate(input_path=str(source), target_path=str(out), logging_level="ERROR")
    sys.path.insert(0, str(out.parent))
    try:
        module = importlib.import_module(f"{out.name}.iaf_psc_delta_example")
        yield module.Neuron_iaf_psc_delta_example
    finally:
        sys.path.remove(str(out.parent))
        for name in [n for n in sys.modules if n == out.name or n.startswith(f"{out.name}.")]:
            del sys.modules[name]


class Run:
    """One neuron plus a record of the spikes it emitted."""

    def __init__(self, cls):
        self.neuron = cls(H)
        self.output_spikes = []
        self.neuron.emit_spike = lambda origin: self.output_spikes.append(round(origin, 6))
        self.t = 0.0

    def step(self, weight=None):
        if weight is not None:
            self.neuron.handle(self.t, weight, "spikes")
        self.neuron.step(self.t, H)
        self.t += H

    def run(self, ms):
        for _ in range(round(ms / H)):
            self.step()

    @property
    def v(self):
        return self.neuron.get_V_m()


def test_without_input_the_neuron_rests_at_E_L(neuron_class):
    sim = Run(neuron_class)
    sim.run(20)
    assert sim.v == pytest.approx(E_L) and sim.output_spikes == []


def test_a_spike_of_weight_one_adds_exactly_one_millivolt(neuron_class):
    sim = Run(neuron_class)
    sim.run(1)
    sim.step(weight=1.0)
    assert sim.v == pytest.approx(E_L + 1.0, abs=1e-9)  # was 1e-6 mV in the first version of the example


def test_simultaneous_spikes_add_up(neuron_class):
    sim = Run(neuron_class)
    sim.neuron.handle(0.0, 1.0, "spikes")
    sim.neuron.handle(0.0, 2.0, "spikes")
    sim.neuron.step(0.0, H)
    assert sim.v == pytest.approx(E_L + 3.0, abs=1e-9)


def test_the_membrane_leaks_back_with_the_time_constant(neuron_class):
    sim = Run(neuron_class)
    sim.step(weight=10.0)  # to -60 mV, well below threshold
    sim.run(TAU_M)  # one time constant later the excess has fallen to 1/e
    assert sim.v == pytest.approx(E_L + 10.0 * math.exp(-1), abs=1e-6)
    assert sim.output_spikes == []


def test_crossing_the_threshold_emits_one_spike_and_resets(neuron_class):
    sim = Run(neuron_class)
    sim.step(weight=20.0)  # -70 + 20 = -50 mV, above the -55 mV threshold
    sim.step()  # the threshold is evaluated at the end of the next update
    assert len(sim.output_spikes) == 1
    assert sim.v == pytest.approx(-70.0, abs=1e-9)  # V_reset


def test_the_refractory_period_lasts_about_refr_T(neuron_class):
    sim = Run(neuron_class)
    sim.step(weight=20.0)
    sim.step()
    refractory_steps = 0
    while sim.neuron.get_refr_t() > 0 and refractory_steps < 1000:
        sim.step()
        refractory_steps += 1
    assert refractory_steps * H == pytest.approx(REFR_T, abs=2 * H)  # was ~0 ms: the timer ran 1000x too fast


def test_spikes_during_the_refractory_period_are_discarded(neuron_class):
    sim = Run(neuron_class)
    sim.step(weight=20.0)
    sim.run(1.0)  # still refractory (refr_T is 2 ms)
    before = len(sim.output_spikes)
    sim.step(weight=20.0)
    sim.run(0.5)
    assert len(sim.output_spikes) == before and sim.v == pytest.approx(-70.0, abs=1e-9)


def test_the_neuron_responds_again_after_the_refractory_period(neuron_class):
    sim = Run(neuron_class)
    sim.step(weight=20.0)
    sim.run(REFR_T + 1.0)
    first = len(sim.output_spikes)
    sim.step(weight=20.0)
    sim.step()
    assert first == 1 and len(sim.output_spikes) == 2
