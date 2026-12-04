// The settings dialog: the button at the right end of the header (its colour is the state) and a dialog that says whether
// the NESTML engine, the docs and the library are ready, offers to fetch the docs and the library, and edits the port and
// the folders for the next start. It is not modal (the editor stays usable beside it) and opens by itself once, when
// NESTML cannot be used, and not again in this tab after it was closed. The text comes from the server's report
// (`setup-state.ts` decides what to show); every string reaches the page through textContent.

import { type Backend, type FetchName, type FetchStatus, type SetupReport } from "./api";
import { el } from "./dom";
import {
  buttonTitle,
  fetchAction,
  isFetching,
  logText,
  overallTone,
  POLL_MS,
  rows,
  settingsChanges,
  settingsFields,
} from "./setup-state";

export const DISMISSED_KEY = "nestml-codium-setup-dismissed";
const FETCHES: FetchName[] = ["docs", "library"];

const describe = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export class SetupDialog {
  private report: SetupReport | null = null;
  private status: Record<FetchName, FetchStatus | null> = { docs: null, library: null };
  private notice = "";
  private timer: number | null = null;
  private readonly button: HTMLButtonElement;
  private readonly dialog: HTMLDialogElement;
  private readonly rowsBox: HTMLElement;
  private readonly noticeBox: HTMLElement;
  private readonly form: HTMLFormElement;

  constructor(
    private readonly backend: Pick<Backend, "setup" | "saveSettings" | "startFetch" | "fetchStatus">,
    private readonly win: Window = window,
  ) {
    const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
    this.button = get("setup");
    this.dialog = get("setup-dialog");
    this.rowsBox = get("setup-rows");
    this.noticeBox = get("setup-notice");
    this.form = get("setup-settings");
    this.button.addEventListener("click", () => (this.dialog.open ? this.close() : this.open(true)));
    get("setup-close").addEventListener("click", () => this.close());
    get("setup-recheck").addEventListener("click", () => void this.refresh(false));
    this.dialog.addEventListener("keydown", (e) => e.key === "Escape" && this.close());
    this.form.addEventListener("submit", (e) => {
      e.preventDefault();
      void this.save();
    });
  }

  /** Ask for the report; opens the dialog when NESTML cannot be used (once per tab). */
  async start(): Promise<void> {
    await this.refresh(true);
  }

  private open(focus: boolean): void {
    if (this.dialog.open) return;
    this.dialog.show(); // not modal
    // the Close button is at the bottom of a tall dialog: focusing it must not scroll the engine row out of sight
    if (focus) document.getElementById("setup-close")?.focus({ preventScroll: true });
    this.dialog.scrollTop = 0;
  }

  private close(): void {
    this.dialog.close();
    if (this.report?.attention) this.remember(); // do not open it again by itself in this tab
    this.button.focus();
  }

  private dismissed(): boolean {
    try {
      return this.win.sessionStorage.getItem(DISMISSED_KEY) === "1";
    } catch {
      return false;
    }
  }

  private remember(): void {
    try {
      this.win.sessionStorage.setItem(DISMISSED_KEY, "1");
    } catch {
      /* only the convenience is lost */
    }
  }

  /** The server's report (it may take seconds: the engine is asked). */
  private async refresh(first: boolean): Promise<void> {
    this.rowsBox.textContent = "Checking NESTML, the docs and the library…";
    try {
      this.report = await this.backend.setup();
      this.status = { ...this.report.fetches };
      this.notice = "";
    } catch (error) {
      this.report = null;
      this.notice = `Could not check the setup: ${describe(error)}`;
    }
    this.render();
    this.renderSettings();
    if (first && this.report?.attention && !this.dismissed()) this.open(false);
    if (FETCHES.some((name) => isFetching(this.status[name]))) this.poll();
  }

  private render(): void {
    const report = this.report;
    this.button.dataset.tone = report ? overallTone(report) : "warn";
    const title = buttonTitle(report);
    this.button.title = title;
    this.button.setAttribute("aria-label", title);
    this.rowsBox.replaceChildren(...(report ? rows(report).map((row) => this.row(report, row)) : []));
    this.noticeBox.textContent = this.notice;
    this.noticeBox.hidden = !this.notice;
  }

  private row(report: SetupReport, row: ReturnType<typeof rows>[number]): HTMLElement {
    const box = el("section", "setup-row");
    box.dataset.tone = row.tone;
    box.dataset.row = row.id;
    box.append(el("h3", "", row.title), el("p", "", row.message));
    if (row.details.length) {
      const list = el("ul");
      for (const text of row.details) list.append(el("li", "", text));
      box.append(list);
    }
    if (row.fetch) {
      const what = row.fetch;
      const action = fetchAction(what, report, this.status[what]);
      const button = el("button", "setup-fetch", action.label);
      button.type = "button";
      button.disabled = !action.enabled;
      button.dataset.fetch = what;
      button.addEventListener("click", () => void this.startFetch(what));
      box.append(button);
      const text = logText(this.status[what]);
      if (text) {
        const log = el("pre", "setup-log", text);
        log.setAttribute("aria-label", `Log of the ${what} fetch`);
        box.append(log);
        queueMicrotask(() => (log.scrollTop = log.scrollHeight));
      }
    }
    return box;
  }

  /** The editable settings (the port and the folders), only when the server reports them (the stand-alone app). */
  private renderSettings(): void {
    this.form.textContent = "";
    const fields = settingsFields(this.report);
    this.form.hidden = fields.length === 0;
    if (!fields.length) return;
    this.form.append(el("h3", "", "Settings for the next start"));
    for (const field of fields) {
      const label = el("label", "", `${field.label} (${field.source})`);
      const input = el("input");
      input.name = field.key;
      input.value = field.value;
      input.type = field.key === "port" ? "number" : "text";
      if (field.key === "port") {
        input.min = "1024";
        input.max = "65535";
      }
      input.autocomplete = "off";
      input.spellcheck = false;
      input.setAttribute("aria-label", field.label);
      label.append(input);
      this.form.append(label);
    }
    const hint = el(
      "p",
      "setup-hint",
      "Blank means the default. The folders must be inside your home folder. The interpreter that runs NESTML is " +
        "not set here: edit the settings file, or set NESTML_PYTHON.",
    );
    const save = el("button", "", "Save");
    save.type = "submit";
    this.form.append(hint, save);
  }

  private async save(): Promise<void> {
    const typed: Record<string, string> = {};
    for (const input of Array.from(this.form.querySelectorAll("input"))) typed[input.name] = input.value;
    const changes = settingsChanges(settingsFields(this.report), typed);
    if (Object.keys(changes).length === 0) {
      this.notice = "Nothing changed.";
    } else {
      try {
        await this.backend.saveSettings(changes);
        this.notice = "Saved. It applies the next time nestml-codium starts.";
      } catch (error) {
        this.notice = `Not saved: ${describe(error)}`;
      }
    }
    this.render();
  }

  private async startFetch(what: FetchName): Promise<void> {
    try {
      this.status[what] = await this.backend.startFetch(what);
      this.notice = "";
    } catch (error) {
      this.notice = `Could not start the fetch: ${describe(error)}`;
    }
    this.render();
    if (isFetching(this.status[what])) this.poll();
  }

  private poll(): void {
    if (this.timer !== null) return;
    this.timer = this.win.setTimeout(async () => {
      this.timer = null;
      const running = FETCHES.filter((name) => isFetching(this.status[name]));
      try {
        for (const name of running) this.status[name] = await this.backend.fetchStatus(name);
      } catch (error) {
        this.notice = `Lost the fetch: ${describe(error)}`;
        this.render();
        return;
      }
      this.render();
      if (FETCHES.some((name) => isFetching(this.status[name]))) this.poll();
      else await this.refresh(false); // the files are there now: ask again what is ready
    }, POLL_MS);
  }
}
