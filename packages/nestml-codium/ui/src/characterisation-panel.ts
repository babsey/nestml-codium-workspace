// The Characterisation tab: how the neuron of the model behaves, as on the NESTML model pages (synaptic response, response
// to a current pulse, f-I curve). It runs on demand (it generates code and simulates: seconds), never while typing; the
// text it ran for is remembered so the tab can say when the model has changed since.

import type { CharOptions, Characterisation } from "./api";
import { readSettings, SETTINGS } from "./characterisation-model";
import { renderResult } from "./characterisation-view";
import { el } from "./dom";

export interface CharacterisationHost {
  text(): string;
  run(code: string, options: Partial<CharOptions>): Promise<Characterisation>;
}

export class CharacterisationPanel {
  private readonly status = el("span", "ch-status");
  private readonly run = el("button", "ch-run", "Run");
  private readonly body = el("div", "ch-body");
  private readonly fields = new Map<string, HTMLInputElement>();
  private ranFor: string | null = null;
  private summaryText = ""; // what the status says about the last run, while the model is as it was
  private token = 0; // a result that arrives after a newer run was started is ignored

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

  private async start(): Promise<void> {
    if (this.run.disabled) return;
    const values = Object.fromEntries([...this.fields].map(([k, f]) => [k, f.value]));
    const { options, error } = readSettings(values);
    if (error) {
      this.status.textContent = error;
      return;
    }
    const code = this.host.text();
    const mine = ++this.token;
    this.run.disabled = true;
    this.status.textContent = "Running…";
    try {
      const result = await this.host.run(code, options);
      if (mine !== this.token) return;
      this.ranFor = code;
      this.body.replaceChildren(...renderResult(result));
      this.summaryText = this.summary(result);
      this.status.textContent = this.summaryText;
      this.fillPlaceholders(result);
    } catch (e) {
      if (mine !== this.token) return;
      this.status.textContent = `failed: ${(e as Error).message}`;
    } finally {
      if (mine === this.token) this.run.disabled = false;
    }
    this.markStale();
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
      pulse_amplitude: r.pulse?.amplitude,
      fi_max: r.fi ? r.fi.currents[r.fi.currents.length - 1] : undefined,
    };
    for (const [key, field] of this.fields) {
      if (key in worked) field.placeholder = worked[key] == null ? "auto" : `auto: ${worked[key]}`;
      else if (!field.value) field.placeholder = String(o[key as keyof CharOptions] ?? "");
    }
  }
}
