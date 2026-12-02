// The version and comparison controls of the toolbar: the versions menu (open another version, which is read-only
// unless it is the latest), "edit as new version", the compare menu with previous/next change, and undo/redo.

import { redo, redoDepth, undo, undoDepth } from "@codemirror/commands";
import { Compartment, EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { Backend } from "./api";
import { CompareView, compareItems, keepBase, parseBase } from "./compare";
import { Menu } from "./menus";

export interface Current {
  id: string;
  version: number;
  /** Hash of the saved text this was loaded from; null when it is an old text being edited as a new version. */
  hash: string | null;
}

export interface VersionBarDeps {
  backend: Backend;
  view: EditorView;
  readOnly: Compartment;
  compare: CompareView;
  current: () => Current | null;
  savedText: () => string;
  setCurrent: (c: Current) => void;
  openVersion: (id: string, version: number) => void;
  status: (message: string) => void;
  changed?: () => void; // the read-only state may have changed
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export class VersionBar {
  private versions: number[] = [];
  private seq = 0;
  private readonly versionsMenu: Menu;
  private readonly compareMenu: Menu;

  constructor(private readonly d: VersionBarDeps) {
    this.versionsMenu = new Menu($("versions"), $("menu-versions"), (v) => {
      const c = d.current();
      if (c) d.openVersion(c.id, Number(v));
    });
    this.compareMenu = new Menu($("compare"), $("menu-compare"), (v) => {
      d.compare.base = parseBase(v);
      void this.refresh(false);
    });
    $("undo").onclick = () => undo(d.view) && d.view.focus();
    $("redo").onclick = () => redo(d.view) && d.view.focus();
    $("previous-change").onclick = () => d.compare.previous(d.view);
    $("next-change").onclick = () => d.compare.next(d.view);
    $("edit-old").onclick = () => this.editOld();
  }

  private get latest(): number {
    return Math.max(0, ...this.versions);
  }

  /** The open version is not the newest: it is shown read-only. */
  get readOnly(): boolean {
    const c = this.d.current();
    return c !== null && this.versions.length > 0 && c.version < this.latest;
  }

  private editOld(): void {
    const c = this.d.current();
    if (!c || !this.readOnly) return;
    this.d.setCurrent({ id: c.id, version: this.latest, hash: null }); // builds on the newest version, as a new one
    this.d.status(`editing v${c.version} as a new version: Save creates v${this.latest + 1}`);
    void this.refresh(false);
  }

  /** Undo and redo are available as far as the history goes. */
  syncHistory(): void {
    ($("undo") as HTMLButtonElement).disabled = undoDepth(this.d.view.state) === 0;
    ($("redo") as HTMLButtonElement).disabled = redoDepth(this.d.view.state) === 0;
  }

  /** Re-read the versions of the open model and redraw the menus, the read-only state and the diff. */
  async refresh(reloadVersions = true): Promise<void> {
    const c = this.d.current();
    if (reloadVersions) {
      this.versions = c ? (await this.d.backend.history(c.id)).map((v) => v.version) : [];
    }
    this.render();
    await this.applyCompare();
  }

  private render(): void {
    const c = this.d.current();
    const open = c?.version ?? null;
    const ro = this.readOnly;
    this.versionsMenu.set(
      [...this.versions]
        .sort((a, b) => b - a)
        .map((v) => ({
          value: String(v),
          label: `v${v}${v === this.latest ? " (latest)" : ""}`,
          selected: v === open,
        })),
    );
    $("versions").querySelector(".current")!.textContent = open === null ? "" : `v${open}`;
    ($("edit-old") as HTMLButtonElement).disabled = !ro;
    this.d.view.dispatch({ effects: this.d.readOnly.reconfigure(EditorState.readOnly.of(ro)) });
    this.d.changed?.();
    const base = (this.d.compare.base = keepBase(this.d.compare.base, this.versions, open));
    this.compareMenu.set(compareItems(this.versions, open, base));
    $("compare").querySelector(".current")!.textContent = base === "off" ? "" : base === "saved" ? "saved" : `v${base}`;
  }

  private async applyCompare(): Promise<void> {
    const seq = ++this.seq;
    const { compare, view } = this.d;
    const base = compare.base;
    for (const id of ["previous-change", "next-change"]) $(id).hidden = base === "off";
    if (base === "off") return compare.show(view, null);
    if (base === "saved") return compare.show(view, this.d.savedText());
    const c = this.d.current();
    try {
      const doc = await this.d.backend.model(c!.id, base);
      if (seq === this.seq) compare.show(view, doc.code);
    } catch (e) {
      if (seq !== this.seq) return;
      compare.base = "off";
      compare.show(view, null);
      this.render();
      this.d.status(`could not load v${base} to compare: ${(e as Error).message}`);
    }
  }
}
