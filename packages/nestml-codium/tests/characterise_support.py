"""Shared by the characterisation tests."""

import sys
from pathlib import Path
from types import SimpleNamespace

import pytest
from nestml_codium.model.characterise.experiments import Model
from nestml_codium.model.characterise.version import nestml_version

EXAMPLE = Path(__file__).parents[3] / "examples" / "iaf_psc_delta.nestml"
VERSION = nestml_version(sys.executable)  # what a runner that cannot run anything must be told: it cannot ask
posix_only = pytest.mark.skipif(sys.platform == "win32", reason="the fake interpreters are shell scripts")


def fake_python(tmp_path, body):
    """An 'interpreter' that is a shell script: stands in for the real worker to test timeouts and crashes."""
    path = tmp_path / "fake-python"
    path.write_text(f"#!/bin/sh\n{body}\n")
    path.chmod(0o755)
    return str(path)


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


SYNAPSE = (
    "model my_static_synapse:\n    parameters:\n        w real = 2.0\n    input:\n        pre_spikes <- spike\n"
    "    output:\n        spike\n    onReceive(pre_spikes):\n        emit_spike(w)\n"
)
