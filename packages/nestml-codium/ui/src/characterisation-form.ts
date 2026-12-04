// The fields of the settings of the Characterisation tab: a number to type, a word to type (with the names that fit as
// suggestions), or a choice of some words. A field is made once and stays, whatever is drawn again.

import type { Characterisation } from "./api";
import { autoValues, type Setting } from "./characterisation-model";
import { el } from "./dom";

export type Field = HTMLInputElement | HTMLSelectElement;

/** The label with the field of a setting; *onCommit* is called when the person ends a change (Enter, or leaving it). */
export function makeField(
  s: Setting,
  onCommit: (field: Field) => void,
  idSuffix = "", // the names a text field offers are in a datalist: one for each panel of the screen needs its own id
): { label: HTMLElement; field: Field } {
  const label = el("label", "", s.label);
  const name = s.unit ? `${s.label} (${s.unit})` : s.label;
  let field: Field;
  if (s.kind === "choice") {
    const select = el("select");
    (s.choices ?? []).forEach((choice, i) => {
      const option = el("option", "", s.labels?.[i] ?? choice);
      option.value = choice;
      select.append(option);
    });
    field = select;
  } else {
    const input = el("input");
    input.type = "text";
    input.inputMode = s.kind === "text" ? "text" : "decimal";
    input.placeholder = s.auto ? "auto" : "";
    if (s.kind === "text") input.setAttribute("list", `ch-names-${s.key}${idSuffix}`);
    field = input;
  }
  field.setAttribute("aria-label", name);
  field.addEventListener("change", () => onCommit(field));
  field.addEventListener("keydown", (e) => (e as KeyboardEvent).key === "Enter" && onCommit(field));
  label.append(field, el("span", "ch-unit", s.unit));
  if (s.kind === "text") label.append(el("datalist")); // filled from the model by `fillPlaceholders`
  const list = label.querySelector("datalist");
  if (list) list.id = `ch-names-${s.key}${idSuffix}`;
  return { label, field };
}

/**
 * What "auto" came to (*worked*, by setting) is shown in the empty fields of those settings, and the other empty fields
 * show the value that is in use (*options*).
 */
export function placeholders(
  fields: ReadonlyMap<string, Field>,
  options: object | undefined,
  worked: Record<string, number | string | null | undefined>,
): void {
  if (!options) return;
  for (const [key, field] of fields) {
    if (!(field instanceof HTMLInputElement)) continue; // a choice has its own value
    if (key in worked) field.placeholder = worked[key] == null ? "auto" : `auto: ${worked[key]}`;
    else if (!field.value) field.placeholder = String((options as Record<string, unknown>)[key] ?? "");
  }
}

/** The placeholders of the settings of the whole run (the panels of the screen have their own). */
export function fillPlaceholders(fields: ReadonlyMap<string, Field>, r: Characterisation): void {
  placeholders(fields, r.options, autoValues(r));
}
