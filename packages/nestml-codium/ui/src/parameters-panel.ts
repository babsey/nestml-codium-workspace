// The Parameters tab, as nest-codium's parameter editor: a section for the model with a row per variable of its
// `parameters` block. A value written as a number is a number input with its unit beside it; focusing the row shows a
// slider as well (not in a narrow panel). Both write into the editor as the value changes, one line at a time, so undo,
// the checks and Save work as for a typed edit. Other values are only shown. Names, units and values are model text,
// shown with textContent / input.value only; the name's tooltip is the comment above or after the declaration.

import { el } from "./dom";
import { ParameterRow, formatNumber, sliderRange, withValue } from "./parameters-model";

export interface ParametersHost {
  text(): string;
  replaceLine(line: number, text: string): void;
  readOnly(): boolean;
}

/** A group of rows with a heading: the parameters, the state. */
export interface ParameterSection {
  title: string;
  rows: ParameterRow[];
}

export class ParametersPanel {
  constructor(
    private readonly root: HTMLElement,
    private readonly host: ParametersHost,
    private readonly sectionsOf: (text: string) => ParameterSection[],
  ) {}

  /** Redraw from the editor's text; a row that has the focus is left alone so typing is not interrupted. */
  refresh(): void {
    if (this.root.contains(document.activeElement)) return;
    const sections = this.sectionsOf(this.host.text()).filter((s) => s.rows.length);
    if (!sections.length) {
      this.root.replaceChildren(el("p", "empty", "This model has no parameters or state block."));
      return;
    }
    this.root.replaceChildren(
      ...sections.map((s) => {
        const section = el("section");
        section.append(el("h3", "", s.title), ...s.rows.map((r) => this.row(r)));
        return section;
      }),
    );
  }

  private row(r: ParameterRow): HTMLElement {
    const row = el("div", "row");
    const name = el("span", "name", r.name);
    if (r.comment) name.title = r.comment;
    const control = el("div", "control");
    row.append(name, control);
    if (r.number === null || !r.editable) {
      const shown = el("span", "value", r.value || "–");
      shown.title = r.value ? "Written as an expression or a word: edit it in the text" : "";
      control.append(shown, el("span", "unit", ""));
      return row;
    }
    const range = sliderRange(r.number, r.integer);
    const slider = el("input");
    slider.type = "range";
    slider.min = String(Math.min(range.min, r.number));
    slider.max = String(Math.max(range.max, r.number));
    slider.step = String(range.step);
    slider.value = String(r.number);
    slider.setAttribute("aria-label", `${r.name} (slider)`);
    const number = el("input");
    number.type = "number";
    number.step = r.integer ? "1" : "any";
    number.value = String(r.number);
    number.setAttribute("aria-label", r.name);
    slider.disabled = number.disabled = this.host.readOnly();
    const write = (raw: number, from: HTMLInputElement): void => {
      if (!Number.isFinite(raw)) return;
      const text = `${formatNumber(raw, r.integer, r.hadPoint)}${r.unit ? ` ${r.unit}` : ""}`;
      const next = withValue(this.host.text().split("\n")[r.line] ?? "", text);
      if (next === null) return;
      if (from !== slider) slider.value = String(raw);
      if (from !== number) number.value = String(raw);
      this.host.replaceLine(r.line, next);
    };
    slider.addEventListener("input", () => write(Number(slider.value), slider));
    number.addEventListener("input", () => number.value !== "" && write(Number(number.value), number));
    for (const input of [slider, number]) {
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === "Escape") (e.target as HTMLElement).blur();
      });
    }
    control.append(slider, number, el("span", "unit", r.unit));
    return row;
  }
}
