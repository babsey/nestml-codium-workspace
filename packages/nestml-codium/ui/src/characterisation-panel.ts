// The Characterisation tab: how the neuron of the model behaves, as on the NESTML model pages (synaptic response, response
// to a current pulse, f-I curve). It runs on demand (it generates code and simulates: seconds), never while typing; the
// text it ran for is remembered so the tab can say when the model has changed since.

import type { CharOptions, Characterisation } from "./api";
import { readSettings, SETTINGS } from "./characterisation-model";
import { DEFAULT_WIDTH, renderResult } from "./characterisation-view";
import { el } from "./dom";

export interface CharacterisationHost {
  text(): string;
  model(): string; // the id of the model on the screen: a change of it is a switch of model
  run(code: string, options: Partial<CharOptions>): Promise<Characterisation>;
  /** A result of an earlier run of this text (kept in files), or null; it never starts a run. */
  stored(code: string, options: Partial<CharOptions>): Promise<Characterisation | null>;
}

export class CharacterisationPanel {
  private readonly status = el("span", "ch-status");
  private readonly run = el("button", "ch-run", "Run");
  private readonly body = el("div", "ch-body");
  private readonly fields = new Map<string, HTMLInputElement>();
  private ranFor: string | null = null;
  private summaryText = ""; // what the status says about the last run, while the model is as it was
  private token = 0; // a result that arrives after a newer run was started is ignored
  private looking = 0; // the same for a look at the stored runs
  private shownModel: string | null = null; // the model of the charts on the screen
  private shown: Characterisation | null = null; // the result on the screen, drawn again when the panel changes width
  private drawnAt = 0; // the width it was drawn for
  private active = false; // charts have been asked for (Run, or a stored run shown): from then on they follow the model

  constructor(
    private readonly root: HTMLElement,
    private readonly host: CharacterisationHost,
  ) {
    this.run.type = "button";
    this.run.title = "Simulate the model: synaptic response, current pulse, f-I curve";
    this.run.addEventListener("click", () => void this.start());
    const bar = el("div", "ch-bar");
    bar.append(this.run, this.status);
    const settings = el("details", "ch-settings");
    settings.append(el("summary", "", "Settings"), this.form());
    this.status.setAttribute("role", "status");
    this.body.append(this.intro());
    root.replaceChildren(bar, settings, this.body);
    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(() => {
        if (this.shown && Math.abs(this.width() - this.drawnAt) >= 8) this.draw(); // not for every pixel
      }).observe(this.body);
    }
  }

  private intro(): HTMLElement {
    return el(
      "p",
      "ch-note",
      "Run simulates the neuron of this model with NESTML's Python code, as in the figures of the NESTML model pages: " +
        "the response to one spike, the response to a current pulse, and the f-I curve. It takes a few seconds.",
    );
  }

  private form(): HTMLElement {
    const form = el("div", "ch-form");
    for (const s of SETTINGS) {
      const label = el("label", "", s.label);
      const input = el("input");
      input.type = "text";
      input.inputMode = "decimal";
      input.placeholder = s.auto ? "auto" : "";
      input.setAttribute("aria-label", s.unit ? `${s.label} (${s.unit})` : s.label);
      input.addEventListener("keydown", (e) => e.key === "Enter" && void this.start());
      this.fields.set(s.key, input);
      label.append(input, el("span", "ch-unit", s.unit));
      form.append(label);
    }
    return form;
  }

  /** The editor's text changed: say so when the charts are for another text. */
  markStale(): void {
    if (this.ranFor === null || this.run.disabled) return;
    this.status.textContent =
      this.host.text() === this.ranFor ? this.summaryText : "The model has changed since this run.";
  }

  private settings(): { options: Partial<CharOptions>; error: string | null } {
    return readSettings(Object.fromEntries([...this.fields].map(([k, f]) => [k, f.value])));
  }

  /** The charts are drawn as wide as the panel, so that their text keeps its size and the plot takes the room. */
  private width(): number {
    const w = this.body.clientWidth;
    return w > 0 ? Math.min(1200, Math.max(280, w)) : DEFAULT_WIDTH;
  }

  private draw(): void {
    if (!this.shown) return;
    this.drawnAt = this.width();
    this.body.replaceChildren(...renderResult(this.shown, this.drawnAt));
  }

  /** Put a result on the screen for the text (and the model) it was made from. */
  private show(result: Characterisation, code: string, model: string, note = ""): void {
    this.ranFor = code;
    this.shownModel = model;
    this.active = true;
    this.shown = result;
    this.draw();
    this.summaryText = note ? this.summary({ ...result, cached: false }) + note : this.summary(result);
    this.status.textContent = this.summaryText;
    this.fillPlaceholders(result);
  }

  /**
   * Bring the charts to the model on the screen. The stored run of its text is shown at once (the server keeps the runs in
   * files). When there is none and the charts are of another model, the model was just switched to: the charts of the old
   * one are dropped and the new one is run, so the charts follow the model (once charts have been asked for: the first
   * open of the tab only explains, and waits for Run). When the model is the same (its text was
   * edited) nothing is replaced: the charts stay, marked as old, until Run.
   */
  async restore(): Promise<void> {
    if (this.run.disabled) return; // a run is going: when it is over, the charts are brought to the model again
    const { options, error } = this.settings();
    if (error) return;
    const code = this.host.text();
    const model = this.host.model();
    const mine = ++this.looking;
    let found: Characterisation | null = null;
    try {
      found = await this.host.stored(code, options);
    } catch {
      return; // the look is only a shortcut: Run still works
    }
    if (mine !== this.looking || this.run.disabled || this.host.text() !== code) return;
    if (found) this.show(found, code, model, " (stored run)");
    else if (this.active && this.shownModel !== model) {
      this.ranFor = null;
      this.shownModel = null;
      this.shown = null;
      this.summaryText = "";
      this.body.replaceChildren(this.intro());
      await this.start();
    }
  }

  private async start(): Promise<void> {
    if (this.run.disabled) return;
    const { options, error } = this.settings();
    if (error) {
      this.status.textContent = error;
      return;
    }
    const code = this.host.text();
    const model = this.host.model();
    const mine = ++this.token;
    this.active = true;
    this.looking++; // a look that is still on its way must not replace this run
    this.run.disabled = true;
    this.status.textContent = "Running…";
    let moved = false;
    try {
      const result = await this.host.run(code, options);
      if (mine !== this.token) return;
      moved = this.host.model() !== model;
      if (!moved) this.show(result, code, model);
    } catch (e) {
      if (mine !== this.token) return;
      this.status.textContent = `failed: ${(e as Error).message}`;
    } finally {
      if (mine === this.token) this.run.disabled = false;
    }
    if (moved)
      await this.restore(); // another model was switched to meanwhile: these charts are not for it
    else this.markStale();
  }

  private summary(r: Characterisation): string {
    if (r.verdict !== "ok") return "";
    return `${r.model ?? "model"}: ${r.duration_s} s${r.cached ? " (from the cache)" : ""}`;
  }

  /** What "auto" came to, shown in the empty fields. */
  private fillPlaceholders(r: Characterisation): void {
    const o = r.options;
    if (!o) return;
    const worked: Record<string, number | null | undefined> = {
      weight: r.psp?.[0]?.weight,
      train_weight: r.train?.[0]?.weight,
      pulse_amplitude: r.pulse?.amplitude,
      fi_max: r.fi ? r.fi.currents[r.fi.currents.length - 1] : undefined,
    };
    for (const [key, field] of this.fields) {
      if (key in worked) field.placeholder = worked[key] == null ? "auto" : `auto: ${worked[key]}`;
      else if (!field.value) field.placeholder = String(o[key as keyof CharOptions] ?? "");
    }
  }
}
