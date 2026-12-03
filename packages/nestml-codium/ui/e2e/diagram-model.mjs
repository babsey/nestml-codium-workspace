// The model the diagram scenarios draw.

export const MODEL = `model wf:
    state:
        V_m mV = -70 mV
    equations:
        V_m' = -(V_m - E_L) / tau_m + I_e / C_m
    parameters:
        C_m pF = 250 pF
        tau_m ms = 10 ms
        E_L mV = -70 mV
        V_th mV = -55 mV
        I_e pA = 0 pA
    input:
        exc_spikes <- excitatory spike
    output:
        spike
    update:
        integrate_odes()
        if V_m >= V_th:
            V_m = E_L
            emit_spike()
`;
