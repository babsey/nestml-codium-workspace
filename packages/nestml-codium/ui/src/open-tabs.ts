// The models open in tabs: which ones, which version each shows, and the unsaved text of a tab that is not on the
// screen (a draft, kept in memory like the tabs of a code editor keep their unsaved files). Pure state: the page draws
// it and decides what to do with it.

export const TABS_KEY = "nestml-codium-tabs";

export interface Tab {
  id: string; // the model
  version: number; // the version it shows (or last showed)
  pinned: boolean; // an older, read-only version: reopening the tab asks for exactly that one
  draft: string | null; // unsaved text, while the tab is not the one on the screen
}

export class OpenTabs {
  private list: Tab[] = [];

  get all(): readonly Tab[] {
    return this.list;
  }

  get(id: string): Tab | undefined {
    return this.list.find((t) => t.id === id);
  }

  /** The model is open in a tab: add one at the end if there is none, and note the version it shows. */
  ensure(id: string, version: number, pinned: boolean): Tab {
    let tab = this.get(id);
    if (!tab) {
      tab = { id, version, pinned, draft: null };
      this.list.push(tab);
    } else {
      tab.version = version;
      tab.pinned = pinned;
    }
    return tab;
  }

  /** Keep what the user left behind when the tab stopped being the one on the screen. */
  stash(id: string, draft: string | null): void {
    const tab = this.get(id);
    if (tab) tab.draft = draft; // not there: closed meanwhile
  }

  /** The draft of the tab, and forget it (the text is back in the editor). */
  takeDraft(id: string): string | null {
    const tab = this.get(id);
    const draft = tab?.draft ?? null;
    if (tab) tab.draft = null;
    return draft;
  }

  hasDraft(id: string): boolean {
    return this.get(id)?.draft != null;
  }

  /** Close a tab. Returns the tab to show instead: the one to its right, else the one to its left, else null. */
  close(id: string): string | null {
    const at = this.list.findIndex((t) => t.id === id);
    if (at < 0) return null;
    const next = this.list[at + 1] ?? this.list[at - 1] ?? null;
    this.list.splice(at, 1);
    return next?.id ?? null;
  }

  /** The tabs other than *id* that hold unsaved text. */
  draftsExcept(id: string): Tab[] {
    return this.list.filter((t) => t.id !== id && t.draft !== null);
  }

  closeOthers(id: string): void {
    this.list = this.list.filter((t) => t.id === id);
  }

  /** Forget the tabs of models that are not there any more. */
  prune(ids: readonly string[]): void {
    const known = new Set(ids);
    this.list = this.list.filter((t) => known.has(t.id));
  }

  /** What is kept in the browser: the tabs, not their drafts. */
  serialize(): string {
    return JSON.stringify(this.list.map((t) => ({ id: t.id, version: t.version, pinned: t.pinned })));
  }

  /** Open the tabs that were kept (anything that is not a list of tabs is ignored). */
  restore(stored: string | null): void {
    if (!stored) return;
    try {
      const data: unknown = JSON.parse(stored);
      if (!Array.isArray(data)) return;
      for (const item of data) {
        if (typeof item?.id === "string" && Number.isInteger(item.version) && item.version > 0) {
          this.ensure(item.id, item.version, item.pinned === true);
        }
      }
    } catch {
      /* a broken value: start with no tabs */
    }
  }
}

/** The file name a tab shows: `<id>_v<N>.nestml`. */
export function tabLabel(tab: Pick<Tab, "id" | "version">): string {
  return `${tab.id}_v${tab.version}.nestml`;
}
