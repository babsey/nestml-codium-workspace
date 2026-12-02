// The parameters of a model as rows to edit, and the text edit that changes one value. Pure text work on top of
// `declarations`. A value written as a number with an optional unit (`-70 mV`, `3`, `0.5`) is editable: its number is
// changed and the unit, the `@` decorator and the comment stay as written. A value that is an expression (`E_L + 5 mV`)
// or not a number (`true`) is only shown, as in nest-codium.

import { declarations } from "./declarations";

export interface ParameterRow {
  name: string;
  type: string;
  value: string; // as written
  number: number | null; // the value when it is a plain number
  unit: string; // what follows the number (`mV`, `1/ms`), "" for none
  integer: boolean; // declared `integer`: the number stays an integer
  hadPoint: boolean; // written with a decimal point: it keeps one
  comment: string | null;
  line: number; // 0-based
  editable: boolean; // a plain number on a line of its own
}

const NUMBER = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)\s*(.*)$/;
const VALUE_PART = /^(\s*[^=#@]*?=\s*)([^#@]*?)(\s*(?:[@#].*)?)$/;

/** A value as a number and a unit, or null when it is anything else (a sum, a call, a name, a word). */
export function parseNumeric(value: string): { number: number; unit: string } | null {
  const m = NUMBER.exec(value.trim());
  if (!m) return null;
  const unit = m[2].trim();
  if (unit && !/^[A-Za-z_][\w]*(?:\s*[*/]\s*[A-Za-z_]\w*|\^-?\d+)*$|^\d+\s*\/\s*[A-Za-z_]\w*$/.test(unit)) return null;
  return { number: Number(m[1]), unit };
}

/** The variables of every block of that name (`parameters`, `state`), in the order of the text. */
function variableRows(text: string, block: string): ParameterRow[] {
  const decls = declarations(text).filter((d) => d.block === block && d.kind === "variable");
  const perLine = new Map<number, number>();
  for (const d of decls) perLine.set(d.line, (perLine.get(d.line) ?? 0) + 1);
  return decls.map((d) => {
    const value = d.value ?? "";
    const parsed = parseNumeric(value);
    return {
      name: d.name,
      type: d.type,
      value,
      number: parsed?.number ?? null,
      unit: parsed?.unit ?? "",
      integer: d.type === "integer",
      hadPoint: (value.trim().split(/\s/)[0] ?? "").includes("."),
      comment: d.comment,
      line: d.line,
      editable: parsed !== null && perLine.get(d.line) === 1,
    };
  });
}

/** The variables of every `parameters` block, in the order of the text. */
export const parameterRows = (text: string): ParameterRow[] => variableRows(text, "parameters");

/** The variables of every `state` block: their initial values, edited the same way. */
export const stateRows = (text: string): ParameterRow[] => variableRows(text, "state");

/** The text of a number as it goes into the script: an integer stays an integer, a float keeps its point. */
export function formatNumber(value: number, integer: boolean, hadPoint: boolean): string {
  if (!Number.isFinite(value)) return "0";
  if (Number.isInteger(value)) return integer || !hadPoint ? String(value) : value.toFixed(1);
  return String(value);
}

/** The range a slider covers: around the value, never claimed to be a limit of NEST. */
export function sliderRange(value: number, integer: boolean): { min: number; max: number; step: number } {
  const span = value === 0 ? 1 : Math.abs(value) * 2;
  const range = { min: value < 0 ? -span : 0, max: span };
  return { ...range, step: integer ? 1 : 10 ** Math.floor(Math.log10(span) - 3) }; // about a thousand steps
}

/** Why *value* cannot be written into a line, or null when it can. */
export function invalidValue(value: string): string | null {
  const v = value.trim();
  if (!v) return "a value is needed";
  if (/[\n\r#@]/.test(v)) return "a value cannot contain #, @ or a line break";
  if (v.length > 200) return "a value is limited to 200 characters";
  return null;
}

/** The new text of *line* with its value replaced, or null if the value is invalid or the line has no value. */
export function withValue(line: string, value: string): string | null {
  if (invalidValue(value)) return null;
  const m = VALUE_PART.exec(line);
  if (!m || !m[2]) return null;
  return `${m[1]}${value.trim()}${m[3]}`;
}
