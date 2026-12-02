import type { Finding, GenerationReport } from "./api";
import { el, findingRow } from "./dom";
import { sortBySeverity } from "./findings-model";

export type Tone = "ok" | "error" | "neutral" | "failed";
export interface Description {
  tone: Tone;
  short: string; // for the header pill
  headline: string;
  explanation: string;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** What to tell the user about a report. `inconclusive` is deliberately not worded as a failure of the model. */
export function describeReport(report: GenerationReport): Description {
  const took = `${report.duration_s.toFixed(1)} s${report.cached ? ", from the cache" : ""}`;
  switch (report.verdict) {
    case "generated":
      return {
        tone: "ok",
        short: "Generation ✓",
        headline: "✓ NESTML generated code for this model",
        explanation:
          `Checked with NESTML's Python target (${took}). ` +
          "This shows NESTML accepts the model, not that it behaves correctly.",
      };
    case "model_errors": {
      const errors = report.findings.filter((f) => f.severity === "error").length;
      return {
        tone: "error",
        short: `Generation ✖ ${plural(errors, "error")}`,
        headline: `✖ NESTML rejects this model (${plural(errors, "error")})`,
        explanation:
          "These errors come from NESTML's own analysis, which every code generator shares, " +
          "so they apply to NEST too. Click one to jump to it.",
      };
    }
    case "inconclusive":
      return {
        tone: "neutral",
        short: "Generation ?",
        headline: "? Inconclusive: the Python target could not process this model",
        explanation:
          "NESTML found no error in the model itself. Its Python target fails on many valid models " +
          "(all the official synapses, for one), so this says nothing against yours." +
          (report.detail ? ` Detail: ${report.detail}` : ""),
      };
    case "timeout":
      return {
        tone: "failed",
        short: "Generation ! timed out",
        headline: "! The check timed out",
        explanation: report.detail ?? "",
      };
    default:
      return {
        tone: "failed",
        short: "Generation ! failed",
        headline: "! The check could not run",
        explanation: report.detail ?? "",
      };
  }
}

export interface GenerationElements {
  dialog: HTMLDialogElement;
  headline: HTMLElement;
  explanation: HTMLElement;
  list: HTMLElement;
  close: HTMLButtonElement;
  trigger: HTMLButtonElement; // the header button that starts a check
  pill: HTMLButtonElement; // the header pill that keeps the last result in view and reopens the dialog
}

const TRIGGER_LABEL = "Check generation";
const TRIGGER_TITLE = "Ask NESTML to generate code for this model (a few seconds)";

/** The dialog that shows one code-generation check. main.ts starts it and hands over the result. */
export class GenerationDialog {
  private running = false;

  constructor(
    private readonly els: GenerationElements,
    private readonly onSelect: (f: Finding) => void,
    private readonly notify: (message: string) => void, // for a result that arrives after the dialog was closed
  ) {
    els.close.addEventListener("click", () => els.dialog.close());
    els.pill.addEventListener("click", () => els.dialog.showModal());
    this.forget();
  }

  /** The text changed: the last result describes other text, so stop showing it. */
  forget(): void {
    if (this.running) return;
    this.els.pill.hidden = true;
  }

  get isRunning(): boolean {
    return this.running;
  }

  start(): void {
    this.running = true;
    this.els.pill.hidden = true;
    this.els.trigger.disabled = true;
    this.setTrigger("Checking generation…", true);
    this.render(
      "running",
      "Asking NESTML to generate code…",
      "This usually takes 2 to 10 seconds, and a minute or more for large models. " +
        "You can close this window and keep editing; the result will then appear in the status line.",
      [],
    );
    this.els.dialog.showModal();
  }

  show(report: GenerationReport, stale = false): void {
    const described = describeReport(report);
    const note = stale ? " The text changed while NESTML was working, so positions may not match any more." : "";
    this.finish(described.tone, described.headline, described.explanation + note, report.findings);
    if (stale) return; // the result is about text that is no longer there
    this.els.pill.className = `pill ${described.tone === "neutral" ? "idle" : described.tone}`;
    this.els.pill.textContent = described.short;
    this.els.pill.title = "Show the code generation result";
    this.els.pill.hidden = false;
  }

  fail(message: string): void {
    this.finish("failed", "! The check could not run", message, []);
  }

  /** The trigger is an icon button: its name and tooltip say what it does, and it shows when it is busy. */
  private setTrigger(label: string, busy: boolean): void {
    const { trigger } = this.els;
    trigger.setAttribute("aria-label", label);
    trigger.title = busy ? label : TRIGGER_TITLE;
    trigger.toggleAttribute("aria-busy", busy);
  }

  private finish(tone: Tone, headline: string, explanation: string, findings: readonly Finding[]): void {
    this.running = false;
    this.els.trigger.disabled = false;
    this.setTrigger(TRIGGER_LABEL, false);
    this.render(tone, headline, explanation, findings);
    if (!this.els.dialog.open) this.notify(`code generation: ${headline}`);
  }

  private render(tone: Tone | "running", headline: string, explanation: string, findings: readonly Finding[]): void {
    this.els.headline.textContent = headline;
    this.els.headline.dataset.tone = tone;
    this.els.explanation.textContent = explanation;
    const rows = sortBySeverity(findings).map((f) =>
      findingRow(f, (picked) => {
        this.els.dialog.close();
        this.onSelect(picked);
      }),
    );
    this.els.list.replaceChildren(...rows);
    if (rows.length === 0 && tone !== "running") this.els.list.append(el("li", "notice", "No findings."));
  }
}
