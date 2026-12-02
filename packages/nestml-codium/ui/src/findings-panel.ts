import type { Finding } from "./api";
import { ICON, el } from "./dom";
import { Counts, displayPosition, sortFindings, summarize, summaryText, wordRange } from "./findings-model";

export interface PanelElements {
  summary: HTMLElement; // "1 error · 2 warnings", or what the check is doing (a status region)
  list: HTMLElement; // <ul> of cards
  pill: HTMLButtonElement; // summary in the header, always visible
}

type Phase = "idle" | "checking" | "done" | "failed";

/** The findings panel as nest-codium shows it (a one-line summary over a card per finding) and the header pill. */
export class FindingsPanel {
  private items: Finding[] = [];
  private phase: Phase = "idle";
  private failure = "";

  constructor(
    private readonly els: PanelElements,
    private readonly onSelect: (f: Finding) => void,
    private readonly sourceLine: (line: number) => string | undefined = () => undefined, // the text of a line (1-based)
  ) {
    els.pill.addEventListener("click", () => this.focusFirst());
    this.render();
  }

  setChecking(): void {
    this.phase = "checking"; // keep the previous list on screen: no flicker between checks
    this.render();
  }

  setFindings(items: readonly Finding[]): void {
    this.items = sortFindings(items);
    this.phase = "done";
    this.render();
  }

  setFailed(message: string): void {
    this.phase = "failed";
    this.items = []; // stale results would claim things about code that was never checked
    this.failure = message;
    this.render();
  }

  focusFirst(): void {
    const first = this.els.list.querySelector<HTMLButtonElement>("li[data-severity] button");
    if (first) first.focus();
    else this.els.list.scrollIntoView?.({ block: "nearest" });
  }

  // -- rendering -------------------------------------------------------------
  private render(): void {
    const counts = summarize(this.items);
    this.renderSummary(counts);
    this.renderList();
    this.renderPill(counts);
  }

  private renderSummary(counts: Counts): void {
    const { summary } = this.els;
    summary.textContent = {
      idle: "Not checked yet",
      checking: "Checking…",
      done: summaryText(counts, " · "),
      failed: "Check failed",
    }[this.phase];
    summary.dataset.phase = this.phase;
    if (this.phase === "done") summary.dataset.ok = String(counts.error === 0);
    else delete summary.dataset.ok;
  }

  private renderList(): void {
    const rows: HTMLElement[] = [];
    if (this.phase === "failed") rows.push(el("li", "notice failed", `The check could not run: ${this.failure}`));
    else if (this.phase === "idle")
      rows.push(el("li", "notice", "The editor checks your code a moment after you stop typing."));
    else if (this.items.length === 0 && this.phase === "done") rows.push(el("li", "notice ok", "✓ No problems found"));
    for (const f of this.items) rows.push(this.card(f));
    this.els.list.replaceChildren(...rows);
    this.els.list.toggleAttribute("aria-busy", this.phase === "checking");
  }

  /** One finding: its severity as a small label, then `code · line L:C — message`. Text only: it is server data. */
  private card(f: Finding): HTMLElement {
    const li = el("li");
    li.dataset.severity = f.severity;
    const button = el("button", "finding-link", `${f.code} — ${f.message}`);
    button.type = "button";
    button.addEventListener("click", () => this.onSelect(f));
    if (f.line !== undefined) {
      const where = el("span", "where", `line ${displayPosition(f)}`);
      where.title = "Where the finding is";
      li.append(where); // top right of the card
    }
    li.append(button);
    const source = this.source(f);
    if (source) li.append(source);
    return li;
  }

  /** The line the finding comes from, indented as little as possible, with the flagged word marked. */
  private source(f: Finding): HTMLElement | null {
    const raw = f.line === undefined ? undefined : this.sourceLine(f.line);
    if (!raw?.trim()) return null;
    const lead = raw.length - raw.trimStart().length;
    const text = raw.trim().slice(0, 200);
    const code = el("code", "source");
    code.title = `Line ${f.line}`;
    if (f.column === undefined) {
      code.textContent = text;
      return code;
    }
    const [from, to] = wordRange(raw, f.column).map((n) => Math.min(Math.max(n - lead, 0), text.length));
    code.append(text.slice(0, from), el("mark", "", text.slice(from, to)), text.slice(to));
    return code;
  }

  private renderPill(counts: Counts): void {
    const { pill } = this.els;
    let kind: string;
    let text: string;
    if (this.phase === "failed") [kind, text] = ["failed", "! Check failed"];
    else if (this.phase === "idle") [kind, text] = ["idle", "Not checked"];
    else if (counts.error) [kind, text] = ["error", `${ICON.error} ${summaryText(counts)}`];
    else if (counts.total) [kind, text] = ["warning", `${ICON.warning} ${summaryText(counts)}`];
    else [kind, text] = ["ok", "✓ No problems"];
    pill.className = `pill ${kind}${this.phase === "checking" ? " busy" : ""}`;
    pill.textContent = text;
    pill.title = this.phase === "checking" ? "Checking…" : "Show findings";
  }
}
