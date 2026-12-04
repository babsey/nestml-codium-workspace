// The fields of the settings of the Characterisation tab: a number to type, a word to type (with the names that fit as
// suggestions), or a choice of some words. A field is made once and stays, whatever is drawn again.

import type { Characterisation } from "./api";
import { autoValues, type Setting } from "./characterisation-model";
import { el } from "./dom";

export type Field = HTMLInputElement | HTMLSelectElement;

export const STEP_DELAY_MS = 400; // a number stepped with the arrows is committed when it stops for this long

/** What a field says: a number field that holds text it cannot read says "?", so that it is not taken for empty. */
export const fieldValue = (field: Field): string =>
  field instanceof HTMLInputElement && field.validity?.badInput ? "?" : field.value;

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
    if (s.kind === "text") input.type = "text";
    else {
      input.type = "number";
      input.step = s.step; // "1" for whole numbers, "any" for the others
      input.inputMode = "decimal";
    }
    input.placeholder = s.auto ? "auto" : "";
    if (s.kind === "text") input.setAttribute("list", `ch-names-${s.key}${idSuffix}`);
    field = input;
  }
  field.setAttribute("aria-label", name);
  commitOn(field, onCommit);
  label.append(field, el("span", "ch-unit", s.unit));
  if (s.kind === "text") label.append(el("datalist")); // filled from the model by `fillPlaceholders`
  const list = label.querySelector("datalist");
  if (list) list.id = `ch-names-${s.key}${idSuffix}`;
  return { label, field };
}

/**
 * *onCommit* is called when the person ends a change: Enter, or leaving the field. The arrows of a number field report a
 * change at every step (many a second while one is held), and each would start a run: those wait until the stepping stops.
 */
function commitOn(field: Field, onCommit: (field: Field) => void): void {
  let stepping = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const now = (): void => {
    clearTimeout(timer);
    onCommit(field);
  };
  // typing makes an InputEvent; the arrows make a plain Event
  field.addEventListener("input", (e) => {
    stepping = field instanceof HTMLInputElement && field.type === "number" && !(e instanceof InputEvent);
  });
  field.addEventListener("change", () => {
    clearTimeout(timer);
    if (stepping) timer = setTimeout(now, STEP_DELAY_MS);
    else now();
  });
  field.addEventListener("keydown", (e) => (e as KeyboardEvent).key === "Enter" && now());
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
