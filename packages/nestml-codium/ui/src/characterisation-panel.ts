// The Characterisation tab: how the neuron of the model behaves, as on the NESTML model pages (synaptic response, response
// to a current pulse, f-I curve). It runs on demand (it generates code and simulates: seconds), never while typing; the
// text it ran for is remembered so the tab can say when the model has changed since.

import type { CharEvent, CharOptions, Characterisation } from "./api";
import { applyEvent, emptyResult, fiProgress, readSettings, SETTINGS, sweepProgress } from "./characterisation-model";
import { GENERAL_KEYS, Groups } from "./characterisation-groups";
import { VariablePicker } from "./characterisation-variables";
import { DEFAULT_WIDTH, renderResult } from "./characterisation-view";
import { el } from "./dom";

export interface CharacterisationHost {
  text(): string;
  model(): string; // the id of the model on the screen: a change of it is a switch of model
  /** The parts of a characterisation as they are made; stops (rejects) when *signal* aborts. */
  stream(
    code: string,
    options: Partial<CharOptions>,
    onEvent: (event: CharEvent) => void,
    signal: AbortSignal,
  ): Promise<void>;
  /** A result of an earlier run of this text (kept in files), or null; it never starts a run. */
  stored(code: string, options: Partial<CharOptions>): Promise<Characterisation | null>;
}

export class CharacterisationPanel {
  private readonly status = el("span", "ch-status");
  private readonly run = el("button", "ch-run", "Run");
  private readonly body = el("div", "ch-body");
  private readonly fields = new Map<string, HTMLInputElement>();
  private readonly intro = this.makeIntro();
  private readonly problem = el("div", "ch-problem-slot");
  private readonly notes = el("div", "ch-notes");
  private readonly groups = new Groups((keys) => this.form(keys));
  private readonly picker = new VariablePicker(() => this.draw());
  private ranFor: string | null = null;
  private summaryText = ""; // what the status says about the last run, while the model is as it was
  private running: { stop: AbortController; model: string } | null = null; // the run that is going
  private arrived: Set<string> | null = null; // the parts that have come, while a run is going or was stopped
  private frame = 0; // the animation frame that will draw what has come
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
    this.setRunning(false);
    this.run.addEventListener("click", () => (this.running ? this.abort("Stopped.") : void this.start()));
    const bar = el("div", "ch-bar");
    bar.append(this.run, this.status);
    const settings = el("details", "ch-settings");
    settings.append(el("summary", "", "Settings"), this.form(GENERAL_KEYS)); // for every figure: the time step
    this.status.setAttribute("role", "status");
    this.body.append(this.intro, this.problem, this.groups.element, this.notes);
    root.replaceChildren(bar, settings, this.picker.element, this.body);
    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(() => {
        if (this.shown && Math.abs(this.width() - this.drawnAt) >= 8) this.draw(); // not for every pixel
      }).observe(this.body);
    }
  }

  private makeIntro(): HTMLElement {
    return el(
      "p",
      "ch-note",
      "Run simulates the neuron of this model with NESTML's Python code, as in the figures of the NESTML model pages: " +
        "the response to one spike, the response to a current pulse, and the f-I curve. It takes a few seconds.",
    );
  }

  /** The fields of some settings; they are made once and stay, whatever is drawn again. */
  private form(keys: readonly string[]): HTMLElement {
    const form = el("div", "ch-form");
    for (const s of SETTINGS.filter((x) => keys.includes(x.key))) {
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
    if (this.ranFor === null || this.running) return;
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
    this.frame = 0;
    if (!this.shown) return;
    this.drawnAt = this.width();
    const progress = this.arrived ? { arrived: this.arrived, stopped: this.running === null } : null;
    const parts = renderResult(this.shown, this.drawnAt, progress, this.picker.selection);
    this.intro.hidden = true;
    if (parts.length === 1 && parts[0].classList.contains("ch-problem")) {
      this.groups.clear(); // the model cannot be simulated: the reason, in place of the figures
      this.notes.replaceChildren();
      this.problem.replaceChildren(parts[0]);
    } else {
      this.problem.replaceChildren();
      this.groups.show(parts);
      this.notes.replaceChildren(...parts.slice(5));
    }
    this.picker.update(this.shown);
  }

  /** Draw at the next frame, once for all the events that came meanwhile (the f-I curve sends a point at a time). */
  private soon(): void {
    if (!this.frame) this.frame = requestAnimationFrame(() => this.draw());
  }

  /** Nothing is drawn: the figures are emptied and the explanation is there again. */
  private clearCharts(): void {
    this.groups.clear();
    this.problem.replaceChildren();
    this.notes.replaceChildren();
    this.intro.hidden = false;
  }

  /** Put a finished result on the screen for the text (and the model) it was made from. */
  private show(result: Characterisation, code: string, model: string, note = ""): void {
    this.ranFor = code;
    this.shownModel = model;
    this.active = true;
    this.shown = result;
    this.arrived = null;
    this.draw();
    this.summaryText = note ? this.summary({ ...result, cached: false }) + note : this.summary(result);
    this.status.textContent = this.summaryText;
    this.fillPlaceholders(result);
  }

  /** Stop the run that is going: the server stops the worker when the request is given up. */
  private abort(message: string): void {
    if (!this.running) return;
    this.running.stop.abort();
    this.running = null;
    this.token++; // what is still on its way is not wanted
    this.setRunning(false);
    this.status.textContent = message;
    this.draw(); // the parts that came stay, the others say they were not made
  }

  private setRunning(on: boolean): void {
    this.run.textContent = on ? "Stop" : "Run";
    this.run.title = on
      ? "Stop the simulation"
      : "Simulate the model: synaptic response, spike train, pulse, f-I curve";
  }

  /**
   * Bring the charts to the model on the screen. The stored run of its text is shown at once (the server keeps the runs in
   * files). When there is none and the charts are of another model, the model was just switched to: the charts of the old
   * one are dropped, a run for the old model that is still going is stopped, and the new one is run, so the charts follow
   * the model (once charts have been asked for: the first open of the tab only explains, and waits for Run). When the
   * model is the same (its text was edited) nothing is replaced: the charts stay, marked as old, until Run.
   */
  async restore(): Promise<void> {
    if (this.running) {
      if (this.running.model === this.host.model()) return; // a run for this model is going
      this.abort(""); // another model was switched to: its charts are wanted, not the ones that are being made
    }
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
    if (mine !== this.looking || this.running || this.host.text() !== code) return;
    if (found) this.show(found, code, model, " (stored run)");
    else if (this.active && this.shownModel !== model) {
      this.ranFor = null;
      this.shownModel = null;
      this.shown = null;
      this.picker.update(null);
      this.arrived = null;
      this.summaryText = "";
      this.clearCharts();
      await this.start();
    }
  }

  /** Run, and show each part as it comes: the quick figures first, the f-I curve growing a point at a time. */
  private async start(): Promise<void> {
    if (this.running) return;
    const { options, error } = this.settings();
    if (error) {
      this.status.textContent = error;
      return;
    }
    const code = this.host.text();
    const model = this.host.model();
    const mine = ++this.token;
    const stop = new AbortController();
    this.running = { stop, model };
    this.active = true;
    this.looking++; // a look that is still on its way must not replace this run
    const partial = emptyResult();
    this.shown = partial;
    this.arrived = new Set();
    this.setRunning(true);
    this.status.textContent = "Starting…";
    this.draw();
    try {
      await this.host.stream(
        code,
        options,
        (event) => {
          if (mine !== this.token) return;
          if (event.part === "stage") {
            this.status.textContent = event.data === "generating" ? "Generating the code…" : "Simulating…";
            return;
          }
          applyEvent(partial, event);
          this.arrived?.add(event.part);
          const fi = fiProgress(partial);
          const sweep = sweepProgress(partial);
          if (event.part === "sweep_point" && sweep) {
            this.status.textContent = `Rate sweep: ${sweep.done} of ${sweep.total} rates…`;
          }
          if (event.part === "fi_point" && fi)
            this.status.textContent = `f-I curve: ${fi.done} of ${fi.total} currents…`;
          this.soon();
        },
        stop.signal,
      );
      if (mine !== this.token) return;
      this.running = null;
      this.setRunning(false);
      this.show(partial, code, model);
      this.markStale();
    } catch (e) {
      if (mine !== this.token || stop.signal.aborted) return;
      this.running = null;
      this.setRunning(false);
      this.status.textContent = `failed: ${(e as Error).message}`;
      this.draw();
    }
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
      sweep_max: r.sweep?.[0]?.rates[r.sweep[0].rates.length - 1],
    };
    for (const [key, field] of this.fields) {
      if (key in worked) field.placeholder = worked[key] == null ? "auto" : `auto: ${worked[key]}`;
      else if (!field.value) field.placeholder = String(o[key as keyof CharOptions] ?? "");
    }
  }
}
