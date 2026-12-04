// The Python tab: the code that NESTML generates for the model, as a read-only view. The generation takes seconds, so it
// is made when the tab is shown for text it has not been made for, and by the Refresh button, never while typing: an
// edit only says that the code is of the text before. Text goes in through textContent or the editor's document only
// (the code and the messages come from the server).

import { syntaxHighlighting } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView, lineNumbers } from "@codemirror/view";
import type { PythonReport } from "./api";
import { el } from "./dom";
import { describeReport } from "./generation";
import { collapseHeader, headerFold } from "./header-fold";
import { highlight } from "./highlight-style";
import { python } from "./python-language";

export interface PythonHost {
  text(): string; // the text of the model in the editor
  python(code: string): Promise<PythonReport>;
  tools?: HTMLElement[]; // buttons of the page that belong in the bar of this panel (the generation check)
}

export class PythonPanel {
  private readonly status = el("span", "py-status");
  private readonly refresh = el("button", "py-btn", "Refresh");
  private readonly copy = el("button", "py-btn", "Copy");
  private readonly pick = el("select", "py-file");
  private readonly note = el("div", "py-note");
  private readonly view: EditorView;
  private files: { name: string; code: string }[] = [];
  private madeFor: string | null = null; // the text the code on the screen was made for
  private running = false;
  private token = 0; // an answer that arrives after a newer request was made is ignored

  constructor(
    root: HTMLElement,
    private readonly host: PythonHost,
  ) {
    this.refresh.type = "button";
    this.refresh.title = "Generate the code again for the text in the editor";
    this.refresh.addEventListener("click", () => void this.generate());
    this.copy.type = "button";
    this.copy.title = "Copy the code to the clipboard";
    this.copy.addEventListener("click", () => void this.copyCode());
    this.pick.setAttribute("aria-label", "Generated file");
    this.pick.hidden = true;
    this.pick.addEventListener("change", () => this.showFile());
    this.status.setAttribute("role", "status");
    const bar = el("div", "py-bar");
    bar.append(this.pick, this.status, ...(host.tools ?? []), this.refresh, this.copy);
    const code = el("div", "py-code");
    this.view = new EditorView({
      parent: code,
      state: EditorState.create({
        doc: "",
        extensions: [
          lineNumbers(),
          headerFold, // the license docstring that opens a generated file starts collapsed
          python,
          syntaxHighlighting(highlight),
          EditorState.readOnly.of(true), // it can be selected and copied, not changed
          EditorView.contentAttributes.of({ "aria-label": "Generated Python code", "aria-readonly": "true" }),
        ],
      }),
    });
    this.note.hidden = true;
    root.replaceChildren(bar, this.note, code);
    this.setEmpty();
  }

  /** The tab is shown, or another model was opened: make the code when the text is not the one it was made for. */
  show(): void {
    if (!this.running && this.madeFor !== this.host.text()) void this.generate();
  }

  /** The text of the editor changed: say that the code is of the text before (it is not made while typing). */
  markStale(): void {
    if (this.running || this.madeFor === null) return;
    if (this.host.text() !== this.madeFor)
      this.status.textContent = this.label("changed since: Refresh to generate again");
  }

  /** Make the code for the text in the editor and show it. */
  async generate(): Promise<void> {
    const code = this.host.text();
    const mine = ++this.token;
    this.running = true;
    this.refresh.disabled = true;
    this.status.textContent = "Generating… (a few seconds)";
    try {
      const report = await this.host.python(code);
      if (mine !== this.token) return;
      this.arrived(report, code);
    } catch (e) {
      if (mine !== this.token) return;
      this.madeFor = null;
      this.files = [];
      this.problem(`! The code could not be generated: ${(e as Error).message}`, "");
      this.status.textContent = "failed";
    } finally {
      if (mine === this.token) {
        this.running = false;
        this.refresh.disabled = false;
      }
    }
  }

  private arrived(report: PythonReport, code: string): void {
    this.madeFor = code;
    this.files = report.files;
    if (!report.files.length) {
      const said = describeReport(report); // why NESTML made none: the model is wrong, or its Python target fails
      this.problem(said.headline, said.explanation);
      this.status.textContent = `no code (${report.duration_s.toFixed(1)} s)`;
      return;
    }
    this.note.hidden = true;
    this.pick.replaceChildren(
      ...report.files.map((f, i) => Object.assign(el("option", "", f.name), { value: String(i) })),
    );
    this.pick.hidden = report.files.length < 2;
    this.pick.value = "0";
    this.showFile();
    const took = `${report.duration_s.toFixed(1)} s${report.cached ? ", from the cache" : ""}`;
    this.status.textContent = `${report.files.map((f) => f.name).join(", ")} · NESTML's Python target, ${took}`;
  }

  private showFile(): void {
    const text = this.files[Number(this.pick.value)]?.code ?? "";
    this.view.dispatch({
      changes: { from: 0, to: this.view.state.doc.length, insert: text },
      selection: { anchor: 0 },
    });
    collapseHeader(this.view);
    this.view.scrollDOM.scrollTop = 0;
    this.copy.disabled = !text;
  }

  private problem(headline: string, explanation: string): void {
    this.note.replaceChildren(el("p", "py-headline", headline), el("p", "py-explanation", explanation));
    this.note.hidden = false;
    this.pick.hidden = true;
    this.view.dispatch({ changes: { from: 0, to: this.view.state.doc.length, insert: "" } });
    this.copy.disabled = true;
  }

  private setEmpty(): void {
    this.status.textContent = "Open this tab to generate the code.";
    this.copy.disabled = true;
  }

  private label(rest: string): string {
    return `${this.files.map((f) => f.name).join(", ") || "code"} · ${rest}`;
  }

  private async copyCode(): Promise<void> {
    const text = this.files[Number(this.pick.value)]?.code ?? "";
    try {
      await navigator.clipboard.writeText(text);
      this.status.textContent = this.label("copied");
    } catch {
      this.view.focus(); // no clipboard (an insecure page): the code is in the view, to select
      this.status.textContent = this.label("the clipboard is not available: select the code and copy it");
    }
  }
}
