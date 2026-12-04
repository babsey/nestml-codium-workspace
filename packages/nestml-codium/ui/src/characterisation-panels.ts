// The panels of the parameter screen: each is a screen of one parameter (or two) with its own settings. They can be added
// for any parameter of the model and removed again. The editors are made once and stay, whatever is drawn again, so a
// field keeps what was typed in it. Text goes in through textContent only (parameter names come from the model).

import type { CharOptions, Characterisation, ScreenOptions } from "./api";
import { fieldValue, makeField, placeholders, type Field } from "./characterisation-form";
import { isPanelSetting, readSettings, SETTINGS } from "./characterisation-model";
import { el } from "./dom";

export const MAX_PANELS = 6; // as the server's limit (`options.MAX_PANELS`)
const KEYS = SETTINGS.filter(isPanelSetting); // the settings of a panel, in the order of the fields

interface Editor {
  element: HTMLElement;
  fields: Map<string, Field>;
  names: HTMLDataListElement[]; // the lists of parameter names that the text fields offer
  base: Map<string, string>; // the accessible name of each field, without the number of the panel
  title: HTMLElement;
  remove: HTMLButtonElement;
}

export class ScreenPanels {
  readonly element = el("div", "ch-panels");
  private readonly editors: Editor[] = [];
  private readonly list = el("div", "ch-panel-list");
  private readonly pick = el("input", "ch-panel-pick");
  private readonly add = el("button", "ch-panel-add", "Add parameter");
  private readonly names = el("datalist");
  private serial = 0; // for the ids of the lists of names

  /** *onCommit* is called when a field of a panel was changed, *onStructure* when a panel was added or removed. */
  constructor(
    private readonly onCommit: (field: Field) => void,
    private readonly onStructure: () => void,
  ) {
    this.pick.type = "text";
    this.pick.placeholder = "parameter";
    this.pick.setAttribute("aria-label", "Parameter to add a panel for");
    this.names.id = "ch-names-screen_add";
    this.pick.setAttribute("list", this.names.id);
    this.add.type = "button";
    this.add.title = `Add a panel for another parameter (up to ${MAX_PANELS})`;
    this.add.addEventListener("click", () => this.addFor(this.pick.value.trim()));
    this.pick.addEventListener("keydown", (e) => e.key === "Enter" && this.addFor(this.pick.value.trim()));
    const row = el("div", "ch-panel-new");
    row.append(this.pick, this.add, this.names);
    this.element.append(this.list, row);
    this.make({});
    this.refresh();
  }

  get count(): number {
    return this.editors.length;
  }

  /** Add a panel for a parameter (empty: the model's usual one) and make its figure. */
  addFor(parameter: string): void {
    if (this.editors.length >= MAX_PANELS) return;
    this.make(parameter ? { screen_param: parameter } : {});
    this.pick.value = "";
    this.refresh();
    this.onStructure();
  }

  /** The settings of every panel, each checked as the settings of the run are; *error* names the panel that is wrong. */
  settings(): { screens: Partial<ScreenOptions>[]; error: string | null } {
    const screens: Partial<ScreenOptions>[] = [];
    for (const [i, editor] of this.editors.entries()) {
      const values = Object.fromEntries([...editor.fields].map(([k, f]) => [k, fieldValue(f)]));
      const { options, error } = readSettings(values, isPanelSetting);
      if (error) return { screens, error: this.editors.length > 1 ? `Panel ${i + 1}: ${error}` : error };
      screens.push(options as Partial<ScreenOptions>);
    }
    return { screens, error: null };
  }

  /** The fields of a panel by setting (for tests and for the e2e helpers). */
  fieldsOf(index: number): ReadonlyMap<string, Field> {
    return this.editors[index]?.fields ?? new Map();
  }

  /** What "auto" came to in each panel is shown in its empty fields, and the model's parameters are offered. */
  fillPlaceholders(r: Characterisation): void {
    this.editors.forEach((editor, i) => {
      const panel = r.screen?.[i];
      placeholders(editor.fields, r.options?.screens?.[i], {
        screen_current: panel?.current,
        screen_param: panel?.param,
      });
      this.retitle(editor, i, panel?.param);
    });
    const choices = (r.parameters ?? []).map((p) => el("option", "", p.name));
    for (const list of [this.names, ...this.editors.flatMap((e) => e.names)])
      list.replaceChildren(...choices.map((o) => o.cloneNode(true)));
  }

  private make(values: Partial<Record<string, string>>): void {
    const id = ++this.serial;
    const fields = new Map<string, Field>();
    const names: HTMLDataListElement[] = [];
    const base = new Map<string, string>();
    const form = el("div", "ch-form");
    for (const s of KEYS) {
      const { label, field } = makeField(s, (f) => this.onCommit(f), `-p${id}`);
      if (values[s.key] !== undefined) field.value = values[s.key]!;
      field.dataset.committed = field.value; // what a panel starts with is not a change
      base.set(s.key, field.getAttribute("aria-label") ?? s.label);
      fields.set(s.key, field);
      const list = label.querySelector("datalist");
      if (list) names.push(list as HTMLDataListElement);
      form.append(label);
    }
    const title = el("span", "ch-panel-title");
    const remove = el("button", "ch-panel-remove", "×");
    remove.type = "button";
    const element = el("div", "ch-panel-editor");
    const head = el("div", "ch-panel-head");
    head.append(title, remove);
    element.append(head, form);
    const editor: Editor = { element, fields, names, base, title, remove };
    remove.addEventListener("click", () => this.removeEditor(editor));
    for (const field of fields.values()) {
      if (field.getAttribute("aria-label")?.startsWith("Parameter")) {
        field.addEventListener("input", () => this.retitle(editor, this.editors.indexOf(editor)));
      }
    }
    this.editors.push(editor);
    this.list.append(element);
  }

  private removeEditor(editor: Editor): void {
    if (this.editors.length <= 1) return; // a screen has one panel at least
    this.editors.splice(this.editors.indexOf(editor), 1);
    editor.element.remove();
    this.refresh();
    this.onStructure();
  }

  /** Number the panels (in the names of their fields too, so that a field can be told from another's), and the buttons. */
  private refresh(): void {
    this.editors.forEach((editor, i) => {
      for (const [key, field] of editor.fields) {
        const base = editor.base.get(key) ?? "";
        field.setAttribute("aria-label", i === 0 ? base : `${base}, panel ${i + 1}`);
      }
      editor.remove.hidden = this.editors.length <= 1;
      editor.remove.setAttribute("aria-label", `Remove panel ${i + 1}`);
      editor.remove.title = `Remove panel ${i + 1}`;
      this.retitle(editor, i);
    });
    this.add.disabled = this.editors.length >= MAX_PANELS;
  }

  private retitle(editor: Editor, index: number, worked?: string | null): void {
    const typed = editor.fields.get("screen_param")?.value.trim();
    const param =
      typed ||
      worked ||
      editor.fields
        .get("screen_param")
        ?.getAttribute("placeholder")
        ?.replace(/^auto: ?/, "");
    editor.title.textContent = `Panel ${index + 1}${param && param !== "auto" ? `: ${param}` : ""}`;
  }
}

/** The settings of the whole run: the fields of the run, and the panels of the screen with the fields of their own. */
export function readRun(
  fields: ReadonlyMap<string, Field>,
  panels: ScreenPanels,
): { options: Partial<CharOptions>; error: string | null } {
  const values = Object.fromEntries([...fields].map(([k, f]) => [k, fieldValue(f)]));
  const whole = readSettings(values, (s) => !isPanelSetting(s));
  const screens = panels.settings();
  return {
    options: { ...whole.options, screens: screens.screens as CharOptions["screens"] },
    error: screens.error ?? whole.error,
  };
}
