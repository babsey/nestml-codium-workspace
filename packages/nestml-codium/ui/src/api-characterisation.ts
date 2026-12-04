// The types of a characterisation (the answers of `/api/characterisation*`), split from `api.ts`.

import type { Finding } from "./api";

/** The settings of a characterisation; null where the server works the value out from the model. */
export interface CharOptions {
  step: number;
  weight: number | null;
  pulse_amplitude: number | null;
  pulse_start: number;
  pulse_stop: number;
  pulse_total: number;
  ramp_max: number | null;
  ramp_duration: number;
  noise_mean: number | null;
  noise_std: number | null;
  noise_duration: number;
  noise_seed: number;
  noise_kind: number;
  noise_tau: number;
  fi_max: number | null;
  fi_points: number;
  fi_duration: number;
  fi_fine_before: number;
  fi_fine_after: number;
  train_rate: number;
  train_weight: number | null;
  train_duration: number;
  train_kind: number;
  train_seed: number;
  burst_spikes: number;
  burst_gap: number;
  mix_exc_rate: number | null;
  mix_inh_rate: number | null;
  mix_duration: number;
  mix_seed: number;
  sweep_points: number;
  sweep_max: number | null;
  sweep_duration: number;
  fi_fine_step: number;
  screen_param: string | null; // the parameter to change (null: the first of the usual ones the model has)
  screen_param2: string | null; // a second parameter: the measure is made for every pair of values (null: none)
  screen_points2: number;
  screen_measure: "rate" | "psp" | "onset";
  screen_from: number; // the values run from screen_from to screen_to times the value of the model
  screen_to: number;
  screen_points: number;
  screen_current: number | null;
  screen_duration: number;
  screens: ScreenOptions[]; // the panels of the screen: each has the screen_* settings
  part_budget: number; // s: the time one long figure (sweep, f-I curve, screen) may take
  run_budget: number; // s: the time the whole run may take (the server stops it after that)
}
export interface CharTrace {
  t: number[]; // ms
  series: Record<string, number[]>; // a state variable: its values at those times
  spikes: number[]; // ms
}
export interface Characterisation {
  verdict: "ok" | "model_errors" | "cannot_simulate" | "timeout" | "internal";
  detail: string | null;
  findings: Finding[];
  model?: string;
  step?: number;
  primary?: string; // the variable that is the plot of its own (V_m)
  variables?: { name: string; unit: string }[];
  threshold?: number | null;
  spike_ports?: string[];
  current?: { name: string; unit: string; via: "port" | "parameter" } | null;
  options?: CharOptions;
  parameters?: { name: string; value: number; unit: string }[]; // the parameters of the model, for the screen
  psp?: (CharTrace & { port: string; weight: number; at: number })[];
  /** A Poisson spike train on each spike port: its spikes (ms), the response and the neuron's own spikes. */
  train?: (CharTrace & {
    port: string;
    effect: "excitatory" | "inhibitory"; // one spike raises or lowers the membrane potential
    rate: number;
    weight: number;
    kind?: "poisson" | "regular" | "bursting"; // missing: a result made before the kind was a setting (Poisson)
    burst?: { spikes: number; gap: number }; // of a bursting train: spikes in a burst, ms between them
    seed: number;
    inputs: number[];
  })[];
  /** A Poisson train on every spike port at once: the excitatory ones at one rate, the inhibitory ones at another.
   * `message` (and nothing else) when the model has fewer than two spike ports. */
  mix?: MixRun | { message: string } | null;
  /** The output rate against the input rate for a Poisson train on each spike port, a point at a time (null: not made). */
  sweep?: { port: string; weight: number; duration: number; rates: number[]; outputs: (number | null)[] }[];
  pulse?: (CharTrace & { amplitude: number; start: number; stop: number }) | null;
  /** A current that rises in a straight line from 0 to `maximum`; `first_spike_at` is the current of the first spike. */
  ramp?: (CharTrace & { maximum: number; duration: number; first_spike_at: number | null }) | null;
  /** A noisy current: a mean and Gaussian noise (held 2 ms, or an Ornstein-Uhlenbeck current); `rate` is in Hz. */
  noise?:
    | (CharTrace & {
        mean: number;
        std: number;
        duration: number;
        seed: number;
        rate: number;
        kind?: "white" | "ou"; // missing: a result made before the kind was a setting (white)
        tau?: number; // ms, of the Ornstein-Uhlenbeck current
      })
    | null;
  fi?: {
    currents: number[]; // the whole curve, in order
    rates: (number | null)[]; // null: not made yet (the curve is sent a point at a time)
    duration: number;
    /** The small steps right after the current at which the neuron starts to fire, on their own (null: none). */
    fine: { onset: number | null; step: number; currents: number[]; rates: (number | null)[] } | null;
    no_onset?: boolean; // the neuron did not fire with any current that was tried: there is no fine segment
  } | null;
  /** The panels of the parameter screen, in order (null: not made yet). */
  screen?: (ScreenResult | null)[];
  /** The long figures that were stopped by their time budget: how far each got. */
  limits?: Record<string, { after_s: number; done: number; of: number }>;
  notes?: string[];
  duration_s: number;
  cached: boolean;
}
/** One measure of the model for each value of one of its parameters: a panel of the screen (`message`: why none). */
export interface ScreenResult {
  param: string | null;
  measure: "rate" | "psp" | "onset";
  unit: string | null; // the unit of the parameter
  baseline?: number; // its value in the model
  values: number[];
  results: (number | null)[]; // null: the measure does not exist for that value (no spike, for the onset)
  duration?: number;
  current?: number | null; // the constant current of the rate
  port?: string | null; // the spike port of the PSP
  weight?: number | null;
  message: string;
  /** With a second parameter: its name, unit, value in the model and values, and `grid[j][i]` for `values2[j]`, `values[i]`. */
  param2?: string;
  unit2?: string;
  baseline2?: number;
  values2?: number[];
  grid?: (number | null)[][];
  /** The screen was stopped by its time budget after `done` of `of` values. */
  incomplete?: { done: number; of: number; after_s: number };
}
/** The settings of one panel of the screen. */
export type ScreenOptions = Pick<
  CharOptions,
  | "screen_param"
  | "screen_param2"
  | "screen_points2"
  | "screen_measure"
  | "screen_from"
  | "screen_to"
  | "screen_points"
  | "screen_current"
  | "screen_duration"
>;
/** The response to a train on every spike port at once (the part `mix`). */
export type MixRun = CharTrace & {
  duration: number;
  seed: number;
  rate: number; // the output rate of the neuron (Hz)
  ports: { port: string; effect: "excitatory" | "inhibitory"; rate: number; weight: number; inputs: number[] }[];
};
/** One part of a characterisation, sent as soon as it is made (`stage` tells what is going on and is not part of it). */
export interface CharEvent {
  part: string;
  data?: unknown;
}
