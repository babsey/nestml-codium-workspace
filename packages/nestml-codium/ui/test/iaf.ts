// A typical NESTML neuron (iaf_psc_exp) for the diagram tests.
export const IAF = `model iaf_psc_exp_neuron:
    state:
        V_m mV = -70 mV
        refr_t ms = 0 ms

    equations:
        kernel I_kernel_exc = exp(-t / tau_syn_exc)
        kernel I_kernel_inh = exp(-t / tau_syn_inh)
        inline I_syn pA = convolve(I_kernel_exc, exc_spikes) - convolve(I_kernel_inh, inh_spikes)
        V_m' = -(V_m - E_L) / tau_m + (I_syn + I_e + I_stim) / C_m

    parameters:
        C_m pF = 250 pF
        tau_m ms = 10 ms
        tau_syn_exc ms = 2 ms
        tau_syn_inh ms = 2 ms
        E_L mV = -70 mV
        V_th mV = -55 mV
        V_reset mV = -70 mV
        refr_T ms = 2 ms
        I_e pA = 0 pA

    input:
        exc_spikes <- excitatory spike
        inh_spikes <- inhibitory spike
        I_stim pA <- continuous

    output:
        spike

    update:
        if refr_t > 0 ms:
            refr_t -= resolution()
        else:
            integrate_odes()
        if V_m >= V_th:
            refr_t = refr_T
            V_m = V_reset
            emit_spike()
`;
