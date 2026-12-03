// The characterisation tab without the DOM: which variables are plotted, what a setting field means, how a value reads.

import type { CharOptions, CharTrace, Characterisation } from "./api";

export const MAX_EXTRA_PLOTS = 3; // besides the main variable, so a model with twenty state variables stays readable

/** The variables to plot for a run: the main one first, then those that change, at most MAX_EXTRA_PLOTS of them. */
export function plotVariables(result: Pick<Characterisation, "primary" | "variables">, trace: CharTrace): string[] {
  const primary = result.primary;
  const names = (result.variables ?? []).map((v) => v.name);
  const moves = (n: string): boolean => {
    const s = trace.series[n] ?? [];
    return s.length > 0 && Math.max(...s) - Math.min(...s) > 1e-9 * Math.max(1, Math.abs(s[0] ?? 0));
  };
  const rest = names.filter((n) => n !== primary && moves(n)).slice(0, MAX_EXTRA_PLOTS);
  return primary && trace.series[primary] ? [primary, ...rest] : rest;
}

export function unitOf(result: Pick<Characterisation, "variables">, name: string): string {
  return result.variables?.find((v) => v.name === name)?.unit ?? "";
}

export const withUnit = (name: string, unit: string): string => (unit ? `${name} (${unit})` : name);

export type SettingKey = keyof CharOptions;

/** The fields of the settings form: a key, a label, a unit, and whether an empty field means "work it out". */
export const SETTINGS: { key: SettingKey; label: string; unit: string; auto: boolean; step: string }[] = [
  { key: "weight", label: "Spike weight", unit: "", auto: true, step: "any" },
  { key: "train_rate", label: "Train rate", unit: "Hz", auto: false, step: "any" },
  { key: "train_weight", label: "Train weight", unit: "", auto: true, step: "any" },
  { key: "train_duration", label: "Train run", unit: "ms", auto: false, step: "any" },
  { key: "train_seed", label: "Train seed", unit: "", auto: false, step: "1" },
  { key: "pulse_amplitude", label: "Pulse current", unit: "pA", auto: true, step: "any" },
  { key: "pulse_start", label: "Pulse start", unit: "ms", auto: false, step: "any" },
  { key: "pulse_stop", label: "Pulse stop", unit: "ms", auto: false, step: "any" },
  { key: "pulse_total", label: "Pulse run", unit: "ms", auto: false, step: "any" },
  { key: "fi_max", label: "Largest current", unit: "pA", auto: true, step: "any" },
  { key: "fi_points", label: "Currents", unit: "", auto: false, step: "1" },
  { key: "fi_duration", label: "Run of each", unit: "ms", auto: false, step: "any" },
  { key: "fi_fine_before", label: "Fine below", unit: "", auto: false, step: "1" },
  { key: "fi_fine_after", label: "Fine above", unit: "", auto: false, step: "1" },
  { key: "fi_fine_step", label: "Fine step", unit: "pA", auto: false, step: "any" },
  { key: "step", label: "Time step", unit: "ms", auto: false, step: "any" },
];

/** The settings in the fields: a number, or null for an empty field of an "auto" setting. A bad field is an error text. */
export function readSettings(values: Record<string, string>): { options: Partial<CharOptions>; error: string | null } {
  const options: Record<string, number | null> = {};
  for (const s of SETTINGS) {
    const raw = (values[s.key] ?? "").trim();
    if (raw === "") {
      if (s.auto) options[s.key] = null;
      continue; // an empty field of the others: the server's default
    }
    const n = Number(raw);
    if (!Number.isFinite(n)) return { options: {}, error: `${s.label} must be a number` };
    options[s.key] = n;
  }
  return { options: options as Partial<CharOptions>, error: null };
}
