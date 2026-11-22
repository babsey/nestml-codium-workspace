import type { Finding } from "./api";
import { Counts, Filter, displayPosition, matchesFilter, sortFindings, summarize, summaryText } from "./findings-model";

export interface PanelElements {
  state: HTMLElement; // "Checking…" / "Up to date" (a status region)
  summary: HTMLElement; // count badges
  filters: HTMLElement; // buttons with data-filter
  list: HTMLElement; // <ul>
  pill: HTMLButtonElement; // summary in the header, always visible
}

type Phase = "idle" | "checking" | "done" | "failed";
const ICON = { error: "✖", warning: "▲", info: "ℹ" } as const;
const FILTER_EMPTY: Record<Filter, string> = {
  all: "No problems found",
  error: "No errors",
  warning: "No warnings",
};

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text; // textContent only: messages come from the server and model code
  return node;
}

/** The findings panel and the header pill. It only shows what it is given; main.ts decides when to check. */
export class FindingsPanel {
  private items: Finding[] = [];
  private filter: Filter = "all";
  private phase: Phase = "idle";
  private failure = "";
  private fresh = false; // do the counts describe a real check? (false before the first one and after a failure)

  constructor(
    private readonly els: PanelElements,
    private readonly onSelect: (f: Finding) => void,
  ) {
    els.filters.addEventListener("click", (event) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-filter]");
      if (button) this.setFilter(button.dataset.filter as Filter);
    });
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
    this.fresh = true;
    this.render();
  }

  setFailed(message: string): void {
    this.phase = "failed";
    this.fresh = false;
    this.items = []; // stale results would claim things about code that was never checked
    this.failure = message;
    this.render();
  }

  setFilter(filter: Filter): void {
    this.filter = filter;
    this.render();
  }

  focusFirst(): void {
    const first = this.els.list.querySelector<HTMLButtonElement>("button.finding");
    if (first) first.focus();
    else this.els.list.scrollIntoView?.({ block: "nearest" });
  }

  // -- rendering -------------------------------------------------------------
  private render(): void {
    const counts = summarize(this.items);
    this.renderState();
    this.renderSummary(counts);
    this.renderFilters(counts);
    this.renderList();
    this.renderPill(counts);
  }

  private renderState(): void {
    const text = { idle: "Not checked yet", checking: "Checking…", done: "Up to date", failed: "Check failed" }[
      this.phase
    ];
    this.els.state.textContent = text;
    this.els.state.dataset.phase = this.phase;
  }

  private renderSummary(counts: Counts): void {
    const n = (count: number) => (this.fresh ? String(count) : "–");
    this.els.summary.replaceChildren(
      el("span", `badge error${counts.error ? "" : " zero"}`, `✖ ${n(counts.error)}`),
      el("span", `badge warning${counts.warning ? "" : " zero"}`, `▲ ${n(counts.warning)}`),
    );
    this.els.summary.setAttribute("aria-label", this.fresh ? summaryText(counts) : "Not checked");
  }

  private renderFilters(counts: Counts): void {
    const count = (label: string, value: number) => (this.fresh ? `${label} (${value})` : label);
    const labels: Record<Filter, string> = {
      all: count("All", counts.total),
      error: count("Errors", counts.error),
      warning: count("Warnings", counts.warning),
    };
    for (const button of this.els.filters.querySelectorAll<HTMLButtonElement>("button[data-filter]")) {
      const f = button.dataset.filter as Filter;
      button.textContent = labels[f];
      button.setAttribute("aria-pressed", String(f === this.filter));
    }
  }

  private renderList(): void {
    const rows: HTMLElement[] = [];
    if (this.phase === "failed") {
      rows.push(el("li", "notice failed", `The check could not run: ${this.failure}`));
    } else if (this.phase === "idle") {
      rows.push(el("li", "notice", "The editor checks your code a moment after you stop typing."));
    }
    const shown = this.items.filter((f) => matchesFilter(f, this.filter));
    if (this.phase !== "failed" && this.phase !== "idle" && shown.length === 0) {
      rows.push(el("li", "notice ok", `✓ ${FILTER_EMPTY[this.filter]}`));
    }
    for (const f of shown) rows.push(this.row(f));
    this.els.list.replaceChildren(...rows);
    this.els.list.toggleAttribute("aria-busy", this.phase === "checking");
  }

  private row(f: Finding): HTMLElement {
    const li = el("li");
    const button = el("button", `finding ${f.severity}`);
    button.type = "button";
    button.title = f.code;
    button.append(
      el("span", "sev", ICON[f.severity]),
      el("span", "sr-only", f.severity),
      el("span", "where", displayPosition(f)),
      el("span", "msg", f.message),
      el("span", "code", f.code),
    );
    button.addEventListener("click", () => this.onSelect(f));
    li.append(button);
    return li;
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
