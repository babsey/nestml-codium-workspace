// The tabs above the editor: which models are open, switching between them and closing them, and what happens to
// unsaved text. Leaving a model for another one keeps its unsaved text in its tab (shown as a dot), so switching tabs
// never discards anything; the text comes back when the tab is chosen again. Closing a tab with unsaved text asks
// first. See open-tabs.ts for the state.

import { OpenTabs, TABS_KEY, tabLabel } from "./open-tabs";
import { renderTabs } from "./tabs-strip";

export interface TabContext {
  /** Show a model (and a version, or null for the latest). */
  go(id: string, version: number | null): void;
  /** True when the user agrees to lose the unsaved text. */
  confirmDiscard(message: string): boolean;
  /** The model on the screen, and whether it holds unsaved text. */
  shown(): { id: string; dirty: boolean } | null;
  /** The unsaved text of the model on the screen is given up. */
  discardShown(): void;
  /** The last tab was closed: nothing is left to show. */
  empty(): void;
}

export class TabController {
  readonly open = new OpenTabs();

  constructor(
    private readonly strip: HTMLElement,
    private readonly ctx: TabContext,
  ) {
    this.open.restore(this.read());
  }

  /** The models that exist: a tab of a model that is gone closes. */
  prune(ids: readonly string[]): void {
    this.open.prune(ids);
    this.write();
  }

  /** The editor is about to show another model: keep what is unsaved in the tab it leaves. */
  leave(id: string, draft: string | null): void {
    this.open.stash(id, draft);
  }

  /** *id* is loaded: it has a tab. Returns the unsaved text its tab kept, if any. */
  arrive(id: string, version: number, pinned: boolean): string | null {
    this.open.ensure(id, version, pinned);
    this.write();
    return this.open.takeDraft(id);
  }

  /** A save made a version of the model: the tab names it (and a model saved for the first time gets one). */
  saved(id: string, version: number): void {
    this.open.ensure(id, version, false);
    this.write();
  }

  /** The model (or the version a tab showed) was deleted: its tab closes, or follows the newest version left. */
  deleted(id: string, version: number | null, latest: number | null): string | null {
    const tab = this.open.get(id);
    if (!tab) return null;
    let next: string | null = null;
    if (version === null || latest === null) next = this.open.close(id);
    else if (tab.version === version) this.open.ensure(id, latest, false);
    this.write();
    return next;
  }

  render(): void {
    const shown = this.ctx.shown();
    renderTabs(
      this.strip,
      this.open.all.map((t) => {
        const here = t.id === shown?.id;
        return {
          id: t.id,
          label: tabLabel(t),
          title: `${t.id} v${t.version}`,
          selected: here,
          dirty: here ? shown.dirty : t.draft !== null,
        };
      }),
      { select: (id) => this.select(id), close: (id) => this.close(id), closeOthers: () => this.closeOthers() },
    );
  }

  private select(id: string): void {
    const tab = this.open.get(id);
    if (tab && id !== this.ctx.shown()?.id) this.ctx.go(id, tab.pinned ? tab.version : null);
  }

  private close(id: string): void {
    const shown = this.ctx.shown();
    const current = shown?.id === id;
    const unsaved = current ? shown.dirty : this.open.hasDraft(id);
    if (unsaved && !this.ctx.confirmDiscard(`Discard the unsaved changes in ${id}?`)) return;
    const next = this.open.close(id);
    this.write();
    if (!current) return this.render();
    this.ctx.discardShown(); // the text goes with the tab
    const tab = next ? this.open.get(next) : undefined;
    if (next) this.ctx.go(next, tab?.pinned ? tab.version : null);
    else this.ctx.empty();
  }

  /** Close all the tabs but the one on the screen; ask when others hold unsaved text. */
  private closeOthers(): void {
    const keep = this.ctx.shown()?.id;
    if (!keep) return; // a model that is not saved has no tab: nothing to keep them for
    const dirty = this.open.draftsExcept(keep);
    if (
      dirty.length &&
      !this.ctx.confirmDiscard(`Discard the unsaved changes in ${dirty.map((t) => t.id).join(", ")}?`)
    ) {
      return;
    }
    this.open.closeOthers(keep);
    this.write();
    this.render();
  }

  private read(): string | null {
    try {
      return localStorage.getItem(TABS_KEY);
    } catch {
      return null;
    }
  }

  private write(): void {
    try {
      if (this.open.all.length === 0) localStorage.removeItem(TABS_KEY);
      else localStorage.setItem(TABS_KEY, this.open.serialize());
    } catch {
      /* only the memory of the tabs is lost */
    }
  }
}
