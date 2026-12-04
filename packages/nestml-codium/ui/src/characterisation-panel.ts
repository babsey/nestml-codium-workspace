// The Characterisation tab: how the neuron of the model behaves, as on the NESTML model pages (synaptic response, response
// to a current pulse, f-I curve). It runs on demand (it generates code and simulates: seconds), never while typing; the
// text it ran for is remembered so the tab can say when the model has changed since.

import type { CharEvent, CharOptions, Characterisation } from "./api";
import { applyEvent, emptyResult, fiProgress, readSettings, SETTINGS, sweepProgress } from "./characterisation-model";
import { ALL_PARTS, GENERAL_KEYS, GROUP_PARTS, GROUPS, Groups, MARKER, type GroupId } from "./characterisation-groups";
import { fillPlaceholders, makeField, type Field } from "./characterisation-form";
import { Estimate, workMs } from "./characterisation-estimate";
import { viewBar } from "./characterisation-views";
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
    parts?: string[], // only these parts (the names of the groups); undefined: all of them
  ): Promise<void>;
  /** A result of an earlier run of this text (kept in files), or null; it never starts a run. */
  stored(code: string, options: Partial<CharOptions>, parts?: string[]): Promise<Characterisation | null>;
}

export class CharacterisationPanel {
  private readonly status = el("span", "ch-status");
  private readonly run = el("button", "ch-run", "Run");
  private readonly body = el("div", "ch-body");
  private readonly fields = new Map<string, Field>();
  private readonly guess = el("p", "ch-estimate"); // how long the figures that are open will take
  private readonly estimator = new Estimate();
  private readonly intro = this.makeIntro();
  private readonly problem = el("div", "ch-problem-slot");
  private readonly notes = el("div", "ch-notes");
  private readonly groups = new Groups((keys, group) => this.form(keys, group));
  private readonly fresh = new Set<GroupId>(); // the groups whose plot on the screen is of this model, text and settings
  private requested: GroupId[] = []; // the parts of the latest run, until its result is shown
  private readonly picker = new VariablePicker(() => this.draw());
  private ranFor: string | null = null;
  private summaryText = ""; // what the status says about the last run, while the model is as it was
  private running: { stop: AbortController; model: string; code: string; parts: GroupId[] } | null = null; // the run that is going
  private arrived: Set<string> | null = null; // the parts that have come, while a run is going or was stopped
  private frame = 0; // the animation frame that will draw what has come
  private token = 0; // a result that arrives after a newer run was started is ignored
  private looking = 0; // the same for a look at the stored runs
  private shownModel: string | null = null; // the model of the charts on the screen
  private shown: Characterisation | null = null; // the result on the screen, drawn again when the panel changes width
  private drawnAt = 0; // the width it was drawn for
  private active = false; // charts have been asked for (Run, or a stored run shown): from then on they follow the model

  constructor(
    root: HTMLElement,
    private readonly host: CharacterisationHost,
  ) {
    this.run.type = "button";
    this.setRunning(false);
    this.run.addEventListener("click", () => (this.running ? this.abort("Stopped.") : void this.start()));
    const bar = el("div", "ch-bar");
    bar.append(this.run, this.status);
    const settings = el("details", "ch-settings");
    settings.append(el("summary", "", "Settings"), this.form(GENERAL_KEYS, "general")); // for every figure: the time step
    this.status.setAttribute("role", "status");
    this.body.append(this.intro, this.problem, this.groups.element, this.notes);
    root.replaceChildren(
      bar,
      viewBar(this.groups, () => void this.viewChanged()),
      this.guess,
      settings,
      this.picker.element,
      this.body,
    );
    this.groups.onOpen((id) => void this.opened(id));
    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(() => {
        if (this.shown && Math.abs(this.width() - this.drawnAt) >= 8) this.draw(); // not for every pixel
      }).observe(this.body);
    }
  }

  /** Another view was chosen: the open figures in it that have no plot are made (the others show their plot). */
  private async viewChanged(): Promise<void> {
    this.refreshEstimate();
    if (!this.active || !this.shown) return;
    const wanted = this.openParts().filter((p) => !this.fresh.has(p));
    if (!wanted.length) return;
    const rest = this.running ? this.unfinished() : [];
    if (this.running) this.abort("");
    await this.start([...new Set([...wanted, ...rest])]);
  }

  private makeIntro(): HTMLElement {
    return el(
      "p",
      "ch-note",
      "Run simulates the neuron of this model with NESTML's Python code, as in the figures of the NESTML model pages: " +
        "the response to one spike, the response to a current pulse, and the f-I curve. It takes a few seconds. " +
        "The buttons below choose what is shown: the behaviour of the synapses, or the response to stimuli.",
    );
  }

  /** The fields of some settings; they are made once and stay, whatever is drawn again. */
  private form(keys: readonly string[], group: GroupId | "general"): HTMLElement {
    const form = el("div", "ch-form");
    for (const s of SETTINGS.filter((x) => keys.includes(x.key))) {
      // a change of a setting makes the figures that depend on it again, no others (Enter or leaving the field)
      const { label, field } = makeField(s, (f) => this.commit(f, group));
      this.fields.set(s.key, field);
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
      this.groups.show(parts, this.plotted());
      this.notes.replaceChildren(...parts.slice(GROUPS.length));
    }
    this.picker.update(this.shown);
  }

  /** The groups that have a plot: made for this text and these settings, or being made by the run that is going. */
  private plotted(): Set<GroupId> {
    return new Set([...this.fresh, ...(this.arrived ? this.requested : [])]);
  }

  /** The figures that are open: a figure that is closed is not made. */
  private openParts(): GroupId[] {
    return ALL_PARTS.filter((id) => this.groups.isOpen(id));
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
    this.fresh.clear();
    this.requested = [];
    this.intro.hidden = false;
  }

  /** Put a finished result on the screen for the text (and the model) it was made from. */
  private show(result: Characterisation, code: string, model: string, covered: GroupId[], note = ""): void {
    if (this.ranFor !== code || this.shownModel !== model) this.fresh.clear(); // the plots of another text are not these
    for (const part of covered) this.fresh.add(part);
    this.requested = [];
    this.ranFor = code;
    this.shownModel = model;
    this.active = true;
    this.shown = result;
    this.arrived = null;
    this.draw();
    this.refreshEstimate();
    this.summaryText = note ? this.summary({ ...result, cached: false }) + note : this.summary(result);
    this.status.textContent = this.summaryText;
    fillPlaceholders(this.fields, result);
  }

  /** Stop the run that is going: the server stops the worker when the request is given up. */
  private abort(message: string): void {
    if (!this.running) return;
    const left = this.unfinished();
    for (const part of left) this.fresh.delete(part); // a curve that stopped half way is not a plot
    for (const part of this.running.parts) if (!left.includes(part)) this.fresh.add(part); // the others are kept
    [this.ranFor, this.shownModel] = [this.running.code, this.running.model]; // what is shown is of this text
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
      : "Simulate the model: synaptic response, spike train, mix of trains, pulse, ramp, noise, f-I curve";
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
      found = await this.host.stored(code, options, this.openParts());
    } catch {
      return; // the look is only a shortcut: Run still works
    }
    if (mine !== this.looking || this.running || this.host.text() !== code) return;
    if (found) this.show(found, code, model, this.openParts(), " (stored run)");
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

  /** A setting was typed (Enter, or the field was left): when it changed, the figures that depend on it are made again. */
  private commit(input: Field, group: GroupId | "general"): void {
    if (input.value === (input.dataset.committed ?? "")) return; // Enter and the change that follows it: once
    input.dataset.committed = input.value;
    this.refreshEstimate();
    void this.changed(group);
  }

  /**
   * The settings of a group changed: make that figure again, and no other (the ones that depend on it with it). A figure
   * that is closed is not made: its plot is dropped, it is made when it is opened. Nothing is drawn yet: the setting waits
   * for Run. A run that is going is stopped, and its parts that are not made yet go on with the new one.
   */
  private async changed(group: GroupId | "general"): Promise<void> {
    if (!this.active || !this.shown) return;
    const affected = group === "general" ? ALL_PARTS : GROUP_PARTS[group];
    const rest = this.running ? this.unfinished() : [];
    if (this.running) this.abort("");
    for (const part of affected) this.fresh.delete(part); // their plots are of other settings now
    const wanted = [...new Set([...affected, ...rest])].filter((p) => this.groups.isOpen(p));
    if (wanted.length) await this.start(wanted);
    else this.draw(); // all closed: they are made when they are opened
  }

  /** What the estimate says for the settings in the fields and the figures that are open. */
  private refreshEstimate(): void {
    const { options, error } = this.settings();
    if (error) return;
    const { text, long } = this.estimator.text(options, this.openParts(), this.shown);
    this.guess.textContent = text;
    this.guess.classList.toggle("ch-long", long);
  }

  /** A group was opened: when it has no plot (it was closed when the others were made, or its settings changed) make it. */
  private async opened(id: GroupId): Promise<void> {
    this.refreshEstimate();
    if (!this.active || !this.shown || this.fresh.has(id)) return;
    const rest = this.running ? this.unfinished() : [];
    if (this.running) this.abort("");
    await this.start([id, ...rest]);
  }

  /** The parts of the run that is going that are not all there yet. */
  private unfinished(): GroupId[] {
    const r = this.shown;
    if (!this.running || !r) return [];
    return this.running.parts.filter((part) => {
      if (!this.arrived?.has(MARKER[part])) return true;
      const progress = part === "sweep" ? sweepProgress(r) : part === "fi" ? fiProgress(r) : null;
      return progress !== null && progress.done < progress.total;
    });
  }

  /**
   * Run, and show each part as it comes: the quick figures first, the f-I curve growing a point at a time. Only the figures
   * that are open are made (*parts* narrows it to some of them). The charts of the other figures stay when they are of this
   * model and text, else all the open figures are made. What was made before with the same settings is served at once, so a
   * run that changes nothing costs nothing.
   */
  private async start(parts?: GroupId[]): Promise<void> {
    if (this.running) return;
    const { options, error } = this.settings();
    if (error) {
      this.status.textContent = error;
      return;
    }
    const code = this.host.text();
    const model = this.host.model();
    const open = this.openParts();
    const same = this.shown !== null && this.shownModel === model && this.ranFor === code; // the charts are of this text
    const wanted = (same && parts ? parts : ALL_PARTS).filter((p) => open.includes(p));
    if (!wanted.length) {
      this.status.textContent = "Open a figure to make it.";
      return;
    }
    const mine = ++this.token;
    const stop = new AbortController();
    this.running = { stop, model, code, parts: wanted };
    this.active = true;
    this.looking++; // a look that is still on its way must not replace this run
    if (!same) this.fresh.clear();
    for (const part of wanted) this.fresh.delete(part); // being made again
    this.requested = wanted;
    const partial = same ? this.shown! : emptyResult();
    this.shown = partial;
    // the parts that are not asked for have "arrived" (their charts stay); the ones that are asked for are being made
    const rest = ALL_PARTS.filter((p) => !wanted.includes(p)).map((p) => MARKER[p]);
    this.arrived = new Set(same ? ["meta", "notes", "verdict", ...rest] : []);
    this.setRunning(true);
    this.status.textContent = same
      ? `Updating: ${wanted.map((p) => GROUPS.find((g) => g.id === p)!.title.toLowerCase()).join(", ")}…`
      : "Starting…";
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
        wanted,
      );
      if (mine !== this.token) return;
      this.running = null;
      this.setRunning(false);
      this.show(partial, code, model, wanted);
      const spent = partial.duration_s;
      if (!partial.cached && spent)
        this.estimator.learn(
          workMs(options, wanted, partial.spike_ports?.length, partial.current != null),
          partial.options?.step ?? 0.1,
          spent,
        );
      this.refreshEstimate();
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
}
