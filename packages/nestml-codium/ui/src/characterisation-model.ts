// The characterisation tab without the DOM: which variables are plotted, what a setting field means, how a value reads.

import type { CharEvent, CharOptions, CharTrace, Characterisation, MixRun, ScreenResult } from "./api";

export const MAX_EXTRA_PLOTS = 3; // besides the main variable, so a model with twenty state variables stays readable

/**
 * The variables to plot for a run. With a *selected* list (the person's choice): those of them that the model has, in the
 * order of the model, also the ones that stay constant; when none of them is in the model (the choice was made for another
 * model) it is as if there were no choice. Without one: the main variable first, then those that change, at most
 * MAX_EXTRA_PLOTS of them.
 */
export function plotVariables(
  result: Pick<Characterisation, "primary" | "variables">,
  trace: CharTrace,
  selected: readonly string[] | null = null,
): string[] {
  const names = (result.variables ?? []).map((v) => v.name);
  if (selected) {
    const chosen = names.filter((n) => selected.includes(n) && trace.series[n]);
    if (chosen.length) return chosen;
  }
  const primary = result.primary;
  const moves = (n: string): boolean => {
    const s = trace.series[n] ?? [];
    return s.length > 0 && Math.max(...s) - Math.min(...s) > 1e-9 * Math.max(1, Math.abs(s[0] ?? 0));
  };
  const rest = names.filter((n) => n !== primary && moves(n)).slice(0, MAX_EXTRA_PLOTS);
  return primary && trace.series[primary] ? [primary, ...rest] : rest;
}

/** The mix of trains of a result, or null when there is none (not made, or the model has fewer than two ports). */
export function mixRun(result: Characterisation): MixRun | null {
  const m = result.mix;
  return m && "ports" in m ? m : null;
}

/** The traces of a result: the synaptic response, the spike trains and the pulse response. */
export function traces(result: Characterisation): CharTrace[] {
  return [
    ...(result.psp ?? []),
    ...(result.train ?? []),
    ...(mixRun(result) ? [mixRun(result)!] : []),
    ...(result.pulse ? [result.pulse] : []),
    ...(result.ramp ? [result.ramp] : []),
    ...(result.noise ? [result.noise] : []),
  ];
}

/** The variables that are plotted in at least one of the traces: what the picker shows as chosen. */
export function plottedVariables(result: Characterisation, selected: readonly string[] | null): string[] {
  const shown = new Set(traces(result).flatMap((t) => plotVariables(result, t, selected)));
  return (result.variables ?? []).map((v) => v.name).filter((n) => shown.has(n));
}

export function unitOf(result: Pick<Characterisation, "variables">, name: string): string {
  return result.variables?.find((v) => v.name === name)?.unit ?? "";
}

export const withUnit = (name: string, unit: string): string => (unit ? `${name} (${unit})` : name);

export type SettingKey = keyof CharOptions;

/** The fields of the settings form: a key, a label, a unit, and whether an empty field means "work it out". */
export interface Setting {
  key: SettingKey;
  label: string;
  unit: string;
  auto: boolean; // an empty field means "work it out"
  step: string;
  /** A number (the default), a word to type (the name of a parameter), or one of some words. */
  kind?: "number" | "text" | "choice";
  choices?: string[];
  labels?: string[]; // what each choice is called in the list (default: the choice itself)
  numeric?: boolean; // the choices are numbers (0, 1, 2) and are sent as numbers
}
export const SETTINGS: Setting[] = [
  { key: "weight", label: "Spike weight", unit: "", auto: true, step: "any" },
  { key: "train_rate", label: "Train rate", unit: "Hz", auto: false, step: "any" },
  { key: "train_weight", label: "Train weight", unit: "", auto: true, step: "any" },
  { key: "train_duration", label: "Train run", unit: "ms", auto: false, step: "any" },
  {
    key: "train_kind",
    label: "Train kind",
    unit: "",
    auto: false,
    step: "",
    kind: "choice",
    choices: ["0", "1", "2"],
    labels: ["Poisson", "regular", "bursting"],
    numeric: true,
  },
  { key: "burst_spikes", label: "Spikes in a burst", unit: "", auto: false, step: "1" },
  { key: "burst_gap", label: "Gap in a burst", unit: "ms", auto: false, step: "any" },
  { key: "train_seed", label: "Train seed", unit: "", auto: false, step: "1" },
  { key: "mix_exc_rate", label: "Excitatory rate", unit: "Hz", auto: true, step: "any" },
  { key: "mix_inh_rate", label: "Inhibitory rate", unit: "Hz", auto: true, step: "any" },
  { key: "mix_duration", label: "Mix run", unit: "ms", auto: false, step: "any" },
  { key: "mix_seed", label: "Mix seed", unit: "", auto: false, step: "1" },
  { key: "sweep_points", label: "Sweep rates", unit: "", auto: false, step: "1" },
  { key: "sweep_max", label: "Sweep top rate", unit: "Hz", auto: true, step: "any" },
  { key: "sweep_duration", label: "Sweep run", unit: "ms", auto: false, step: "any" },
  { key: "pulse_amplitude", label: "Pulse current", unit: "pA", auto: true, step: "any" },
  { key: "pulse_start", label: "Pulse start", unit: "ms", auto: false, step: "any" },
  { key: "pulse_stop", label: "Pulse stop", unit: "ms", auto: false, step: "any" },
  { key: "pulse_total", label: "Pulse run", unit: "ms", auto: false, step: "any" },
  { key: "ramp_max", label: "Ramp top current", unit: "pA", auto: true, step: "any" },
  { key: "ramp_duration", label: "Ramp run", unit: "ms", auto: false, step: "any" },
  { key: "noise_mean", label: "Noise mean current", unit: "pA", auto: true, step: "any" },
  { key: "noise_std", label: "Noise std", unit: "pA", auto: true, step: "any" },
  { key: "noise_duration", label: "Noise run", unit: "ms", auto: false, step: "any" },
  {
    key: "noise_kind",
    label: "Noise kind",
    unit: "",
    auto: false,
    step: "",
    kind: "choice",
    choices: ["0", "1"],
    labels: ["white (held 2 ms)", "correlated (OU)"],
    numeric: true,
  },
  { key: "noise_tau", label: "Noise correlation time", unit: "ms", auto: false, step: "any" },
  { key: "noise_seed", label: "Noise seed", unit: "", auto: false, step: "1" },
  { key: "fi_max", label: "Largest current", unit: "pA", auto: true, step: "any" },
  { key: "fi_points", label: "Currents", unit: "", auto: false, step: "1" },
  { key: "fi_duration", label: "Run of each", unit: "ms", auto: false, step: "any" },
  { key: "fi_fine_before", label: "Fine below", unit: "", auto: false, step: "1" },
  { key: "fi_fine_after", label: "Fine above", unit: "", auto: false, step: "1" },
  { key: "fi_fine_step", label: "Fine step", unit: "pA", auto: false, step: "any" },
  { key: "screen_param", label: "Parameter", unit: "", auto: true, step: "", kind: "text" },
  { key: "screen_param2", label: "Second parameter", unit: "", auto: false, step: "", kind: "text" },
  { key: "screen_points2", label: "Values of the second", unit: "", auto: false, step: "1" },
  {
    key: "screen_measure",
    label: "Measure",
    unit: "",
    auto: false,
    step: "",
    kind: "choice",
    choices: ["rate", "psp", "onset"],
  },
  { key: "screen_from", label: "From (times the value)", unit: "", auto: false, step: "0.1" },
  { key: "screen_to", label: "To (times the value)", unit: "", auto: false, step: "0.1" },
  { key: "screen_points", label: "Values", unit: "", auto: false, step: "1" },
  { key: "screen_current", label: "Current of the rate", unit: "pA", auto: true, step: "any" },
  { key: "screen_duration", label: "Run of each value", unit: "ms", auto: false, step: "any" },
  { key: "part_budget", label: "Time limit of a figure", unit: "s", auto: false, step: "any" },
  { key: "run_budget", label: "Time limit of a run", unit: "s", auto: false, step: "any" },
  { key: "step", label: "Time step", unit: "ms", auto: false, step: "0.01" },
];

/** Whether a setting is one of a panel of the parameter screen (each panel has fields of its own for these). */
export const isPanelSetting = (s: Setting): boolean => s.key.startsWith("screen_");

/**
 * The settings in the fields: a number, or null for an empty field of an "auto" setting. A bad field is an error text.
 * Only the settings that *include* says yes to are read (the settings of the run, or those of a panel of the screen).
 */
export function readSettings(
  values: Record<string, string>,
  include: (s: Setting) => boolean = () => true,
): { options: Partial<CharOptions>; error: string | null } {
  const options: Record<string, number | string | null> = {};
  for (const s of SETTINGS.filter(include)) {
    const raw = (values[s.key] ?? "").trim();
    if (raw === "") {
      if (s.auto) options[s.key] = null;
      continue; // an empty field of the others: the server's default
    }
    if (s.kind === "text" || (s.kind === "choice" && !s.numeric)) {
      options[s.key] = raw; // a word: the server checks it
      continue;
    }
    const n = Number(raw);
    if (!Number.isFinite(n)) return { options: {}, error: `${s.label} must be a number` };
    options[s.key] = n;
  }
  return { options: options as Partial<CharOptions>, error: null };
}

/** The result before any part has come. */
export function emptyResult(): Characterisation {
  return {
    verdict: "ok",
    detail: null,
    findings: [],
    psp: [],
    train: [],
    mix: null,
    sweep: [],
    pulse: null,
    ramp: null,
    noise: null,
    fi: null,
    screen: [],
    limits: {},
    notes: [],
    duration_s: 0,
    cached: false,
  };
}

/** Add one event to the result (in place), as the server adds them up (`model/characterise/events.py`). */
export function applyEvent(r: Characterisation, event: CharEvent): Characterisation {
  const data = event.data as never;
  switch (event.part) {
    case "verdict":
    case "meta":
      Object.assign(r, data);
      // a panel that was removed: the facts of the run say how many there are now
      if (r.options?.screens && r.screen && r.screen.length > r.options.screens.length)
        r.screen = r.screen.slice(0, r.options.screens.length);
      break;
    case "psp":
    case "train":
    case "mix":
    case "pulse":
    case "ramp":
    case "noise":
      (r as unknown as Record<string, unknown>)[event.part] = data;
      break;
    case "screen": {
      // one panel of the parameter screen: {index, panel}
      const { index, panel } = data as { index: number; panel: ScreenResult };
      const panels = [...(r.screen ?? [])];
      while (panels.length <= index) panels.push(null);
      panels[index] = panel;
      r.screen = panels;
      break;
    }
    case "limit": {
      const { part, ...rest } = data as { part: string; after_s: number; done: number; of: number };
      r.limits = { ...r.limits, [part]: rest };
      break;
    }
    case "notes":
      r.notes = [...(r.notes ?? []), ...(data as string[])];
      break;
    case "sweep_plan": {
      if (r.limits) delete r.limits.sweep; // made again: the stop of the run before is not this one's
      const plan = data as { duration: number; ports: { port: string; weight: number; rates: number[] }[] };
      r.sweep = plan.ports.map((p) => ({
        port: p.port,
        weight: p.weight,
        duration: plan.duration,
        rates: [...p.rates],
        outputs: p.rates.map(() => null),
      }));
      break;
    }
    case "sweep_point": {
      const point = data as { port: string; rate: number; out: number };
      const run = r.sweep?.find((s) => s.port === point.port);
      if (run) run.outputs[run.rates.indexOf(point.rate)] = point.out;
      break;
    }
    case "fi_plan": {
      if (r.limits) delete r.limits.fi;
      const plan = data as {
        currents: number[];
        duration: number;
        fine: { onset: number | null; step: number; currents: number[] } | null;
        no_onset?: boolean;
      };
      r.fi = {
        currents: [...plan.currents],
        rates: plan.currents.map(() => null),
        duration: plan.duration,
        fine: plan.fine ? { ...plan.fine, rates: plan.fine.currents.map(() => null) } : null,
        no_onset: plan.no_onset === true,
      };
      break;
    }
    case "fi_point": {
      const fi = r.fi!;
      const point = data as { current: number; rate: number };
      fi.rates[fi.currents.indexOf(point.current)] = point.rate;
      if (fi.fine) fi.fine.rates = fi.fine.currents.map((c) => fi.rates[fi.currents.indexOf(c)]);
      break;
    }
    case "full":
      for (const key of Object.keys(r)) delete (r as unknown as Record<string, unknown>)[key];
      Object.assign(r, data);
      break;
    default:
      break; // a stage: not part of the result
  }
  return r;
}

/** How far the rate sweep is, over all the spike ports: the input rates done and all of them (null: no sweep). */
export function sweepProgress(r: Characterisation): { done: number; total: number } | null {
  if (!r.sweep?.length) return null;
  const all = r.sweep.flatMap((s) => s.outputs);
  return { done: all.filter((x) => x !== null).length, total: all.length };
}

/** How far the f-I curve is: the currents done and all of them (null: no curve). */
export function fiProgress(r: Characterisation): { done: number; total: number } | null {
  const fi = r.fi;
  return fi ? { done: fi.rates.filter((x) => x !== null).length, total: fi.rates.length } : null;
}

/** What "auto" came to in a result, for the settings that can be left to the model (shown in their empty fields). */
export function autoValues(r: Characterisation): Record<string, number | string | null | undefined> {
  return {
    weight: r.psp?.[0]?.weight,
    train_weight: r.train?.[0]?.weight,
    mix_exc_rate: mixRun(r)?.ports.find((p) => p.effect !== "inhibitory")?.rate,
    mix_inh_rate: mixRun(r)?.ports.find((p) => p.effect === "inhibitory")?.rate,
    pulse_amplitude: r.pulse?.amplitude,
    ramp_max: r.ramp?.maximum,
    noise_mean: r.noise?.mean,
    noise_std: r.noise?.std,
    fi_max: r.fi ? r.fi.currents[r.fi.currents.length - 1] : undefined,
    sweep_max: r.sweep?.[0]?.rates[r.sweep[0].rates.length - 1],
  };
}
