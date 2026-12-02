// The library explorer in the left panel: the NESTML library models grouped by kind; a click loads one into the
// editor (not into the workspace until Save). Names are server data: set with textContent only.

import type { Backend } from "./api";
import { el } from "./dom";

export class LibraryPanel {
  private loaded = false;

  constructor(
    private readonly backend: Backend,
    private readonly list: HTMLElement,
    private readonly note: HTMLElement,
    private readonly pick: (kind: string, name: string) => void,
  ) {}

  /** Fetch the library the first time the panel is opened. */
  async load(): Promise<void> {
    if (this.loaded) return;
    try {
      const items = await this.backend.library();
      this.loaded = items.length > 0; // an empty library is asked again: `nestml-fetch-models` may have run since
      this.note.hidden = items.length > 0;
      this.note.textContent = "The library is empty: run `nestml-fetch-models` to download the NESTML models.";
      const groups = [...new Set(items.map((i) => i.kind))].map((kind) => {
        const ul = el("ul");
        for (const i of items.filter((x) => x.kind === kind)) {
          const li = el("li", "", i.name);
          li.tabIndex = 0;
          li.onclick = () => this.pick(kind, i.name);
          li.onkeydown = (e) => e.key === "Enter" && this.pick(kind, i.name);
          ul.append(li);
        }
        return [el("h3", "", kind), ul];
      });
      this.list.replaceChildren(...groups.flat());
    } catch (e) {
      this.note.hidden = false;
      this.note.textContent = `Library failed: ${(e as Error).message}`;
    }
  }
}
