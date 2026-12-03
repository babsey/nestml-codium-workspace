// The models the characterisation scenarios use.
import { readFileSync } from "node:fs";
import path from "node:path";
import { ROOT } from "./lib.mjs";

export const NEURON = readFileSync(path.join(ROOT, "examples", "iaf_psc_delta.nestml"), "utf8");
export const TWO_PORTS = `model two_ports:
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
`;
export const SYNAPSE =
  "model my_static_synapse:\n    parameters:\n        w real = 2.0\n    input:\n        pre_spikes <- spike\n" +
  "    output:\n        spike\n    onReceive(pre_spikes):\n        emit_spike(w)\n";
