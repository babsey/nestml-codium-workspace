// The diff view: shows the editor's text against the saved text or another version (@codemirror/merge, unified
// style). The Compare menu picks the base; the previous/next buttons walk through the changes.

import { goToNextChunk, goToPreviousChunk, unifiedMergeView } from "@codemirror/merge";
import { Compartment, Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { MenuItem } from "./menus";

export type CompareBase = "off" | "saved" | number;

/** The menu entries: off, against the saved text, and against every version other than the one open. */
export function compareItems(versions: number[], open: number | null, chosen: CompareBase): MenuItem[] {
  const item = (value: CompareBase, label: string): MenuItem => ({
    value: String(value),
    label,
    selected: value === chosen,
  });
  return [
    item("off", "No comparison"),
    item("saved", "Changes since saved"),
    ...[...versions]
      .filter((v) => v !== open)
      .sort((a, b) => b - a)
      .map((v) => item(v, `Against v${v}`)),
  ];
}

/** A menu value back into a base: "off", "saved" or a version number. */
export function parseBase(value: string): CompareBase {
  return value === "off" || value === "saved" ? value : Number(value);
}

/** The base kept when the versions change: a version that no longer exists falls back to "off". */
export function keepBase(base: CompareBase, versions: number[], open: number | null): CompareBase {
  return typeof base === "number" && (base === open || !versions.includes(base)) ? "off" : base;
}

export class CompareView {
  private readonly slot = new Compartment();
  base: CompareBase = "off";

  /** The extension to put in the editor's state. */
  get extension(): Extension {
    return this.slot.of([]);
  }

  /** Show *text* as the old side, or the plain editor for null. */
  show(view: EditorView, original: string | null): void {
    view.dispatch({
      effects: this.slot.reconfigure(
        original === null ? [] : unifiedMergeView({ original, mergeControls: false, gutter: true }),
      ),
    });
  }

  next(view: EditorView): void {
    goToNextChunk(view);
  }

  previous(view: EditorView): void {
    goToPreviousChunk(view);
  }
}
