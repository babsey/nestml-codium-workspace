// What a parameter preset takes from the model and how it goes back into it. Pure text work on top of
// `parameters-model`: only the numbers of the `parameters` block, written as a value and its unit.

import type { Preset } from "./api";
import { ParameterRow, withValue } from "./parameters-model";

/** The values a preset keeps: each editable number of the parameters, as written (`10 ms`). */
export function presetValues(rows: readonly ParameterRow[]): Record<string, string> {
  return Object.fromEntries(rows.filter((r) => r.editable).map((r) => [r.name, r.value.trim()]));
}

export interface Application {
  changes: { line: number; text: string }[]; // the new text of the lines that change
  applied: number; // values of the preset that the model has (changed or already so)
  missing: string[]; // values of the preset for parameters the model has not got as an editable number
}

/** What applying *preset* to the text does. Parameters the preset does not name stay as they are. */
export function applicationOf(text: string, rows: readonly ParameterRow[], preset: Preset): Application {
  const lines = text.split("\n");
  const byName = new Map(rows.filter((r) => r.editable).map((r) => [r.name, r]));
  const out: Application = { changes: [], applied: 0, missing: [] };
  for (const [name, value] of Object.entries(preset.values)) {
    const row = byName.get(name);
    const next = row ? withValue(lines[row.line] ?? "", value) : null;
    if (!row || next === null) {
      out.missing.push(name);
      continue;
    }
    out.applied++;
    if (next !== lines[row.line]) out.changes.push({ line: row.line, text: next });
  }
  return out;
}

/** Whether the model's parameters are those of the preset (every value it names is there and equal). */
export function matches(rows: readonly ParameterRow[], preset: Preset): boolean {
  const values = presetValues(rows);
  return Object.entries(preset.values).every(([name, value]) => values[name] === value);
}
