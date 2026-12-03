// The variable picker of the Characterisation tab: which state variables the trace charts show. The run records all of them,
// so the choice only changes what is drawn (no new run). It is kept in the browser (localStorage) by name: a choice made for
// one model applies to another that has variables of those names, and to none of them it means "the automatic choice".

import type { Characterisation } from "./api";
import { plottedVariables, withUnit } from "./characterisation-model";
import { el } from "./dom";

export const VARIABLES_KEY = "nestml-codium-characterisation-variables";

function read(): string[] | null {
  try {
    const stored = JSON.parse(localStorage.getItem(VARIABLES_KEY) ?? "null");
    return Array.isArray(stored) && stored.every((x) => typeof x === "string") ? stored : null;
  } catch {
    return null;
  }
}

function write(selected: string[] | null): void {
  try {
    if (selected === null) localStorage.removeItem(VARIABLES_KEY);
    else localStorage.setItem(VARIABLES_KEY, JSON.stringify(selected));
  } catch {
    /* only the memory of the choice is lost */
  }
}

export class VariablePicker {
  readonly element = el("details", "ch-vars");
  private readonly summary = el("summary", "", "Variables");
  private readonly list = el("div", "ch-var-list");
  private readonly auto = el("button", "ch-var-auto", "Automatic");
  private choice: string[] | null = read(); // null: automatic
  private result: Characterisation | null = null;
  private signature = ""; // of what is drawn: the list, the checks and whether the choice is automatic

  constructor(private readonly onChange: () => void) {
    this.auto.type = "button";
    this.auto.title = "Plot the main variable and the ones that change";
    this.auto.addEventListener("click", () => this.choose(null));
    this.element.append(this.summary, this.list);
    this.update(null);
  }

  /** The choice to draw with: the names that were picked, or null for the automatic one. */
  get selection(): readonly string[] | null {
    return this.choice;
  }

  /** Show the variables of this result, with the ones that are plotted checked. */
  update(result: Characterisation | null): void {
    this.result = result;
    const variables = result?.variables ?? [];
    // the same list and the same checks as on the screen: leave it alone (a result that is still coming asks again and
    // again, and a click on a box that is being rebuilt is lost)
    const shown = variables.length ? plottedVariables(result!, this.choice) : [];
    const signature = JSON.stringify([variables.map((v) => [v.name, v.unit]), shown, this.choice === null]);
    if (signature === this.signature) return;
    this.signature = signature;
    if (!variables.length) {
      this.summary.textContent = "Variables";
      this.list.replaceChildren(el("p", "ch-note", "The variables of the model are listed when it runs."));
      return;
    }
    const on = new Set(shown);
    this.summary.textContent = `Variables (${on.size} of ${variables.length}${this.choice ? "" : ", automatic"})`;
    const boxes = variables.map((v) => {
      const label = el("label", "ch-var");
      const input = el("input");
      input.type = "checkbox";
      input.checked = on.has(v.name);
      input.addEventListener("change", () => this.toggle(v.name, input.checked));
      label.append(input, el("span", "", withUnit(v.name, v.unit)));
      return label;
    });
    this.auto.disabled = this.choice === null;
    this.list.replaceChildren(this.auto, ...boxes);
  }

  private toggle(name: string, on: boolean): void {
    const names = (this.result?.variables ?? []).map((v) => v.name);
    const now = new Set(plottedVariables(this.result!, this.choice)); // what is plotted now becomes the choice
    if (on) now.add(name);
    else now.delete(name);
    const picked = names.filter((n) => now.has(n));
    this.choose(picked.length ? picked : null); // nothing left to plot: back to the automatic choice
  }

  private choose(selected: string[] | null): void {
    this.choice = selected;
    write(selected);
    this.update(this.result);
    this.onChange();
  }
}
