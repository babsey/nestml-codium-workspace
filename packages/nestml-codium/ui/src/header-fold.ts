// The header of a model: the comment lines and docstrings above the first line of code. It is long in many models
// (what the model is, where it comes from) and pushes the code down, so it starts collapsed when a model is opened. A
// marker in the gutter folds and unfolds it again. Only the opening of a model collapses it: what the person does to
// it afterwards is theirs.

import { codeFolding, foldEffect, foldGutter, foldKeymap, foldService } from "@codemirror/language";
import type { EditorState, Extension, Text } from "@codemirror/state";
import { keymap, type EditorView } from "@codemirror/view";

const MIN_LINES = 3; // a header of fewer lines hides too little to be worth it

/**
 * The range that folds the header: from the end of its first line (which stays to say what it is) to the end of its
 * last line. null when there is no header, or it is too short, or no code follows it (a docstring that is never closed
 * would otherwise take the whole model, and a text of comments only has nothing to show instead). A header is made of
 * lines that are comments (`#`), inside a `"""` docstring, or empty, from the first line of the text up to the first
 * line of code.
 */
export function headerRange(doc: Text): { from: number; to: number } | null {
  let inDocstring = false;
  let last = 0; // the last line that is the header's (not an empty one at its end)
  let code = false; // a line of code follows the header
  for (let n = 1; n <= doc.lines; n++) {
    const text = doc.line(n).text;
    const quotes = (text.match(/"""/g) ?? []).length;
    const belongs = inDocstring || quotes > 0 || text.trim() === "" || text.trim().startsWith("#");
    if (!belongs) {
      code = true;
      break;
    }
    if (quotes % 2 === 1) inDocstring = !inDocstring;
    if (text.trim() !== "") last = n;
  }
  if (!code || last < MIN_LINES) return null;
  return { from: doc.line(1).to, to: doc.line(last).to };
}

/** The folding of the header: a marker in the gutter on its first line, and the keys of CodeMirror's folding. */
export const headerFold: Extension = [
  codeFolding({ placeholderText: "…" }),
  foldGutter(),
  keymap.of(foldKeymap),
  foldService.of((state: EditorState, lineStart: number) => {
    const range = headerRange(state.doc);
    return range && lineStart === state.doc.line(1).from ? range : null;
  }),
];

/** Collapse the header of the text that was just put into the editor (nothing when there is none). */
export function collapseHeader(view: EditorView): void {
  const range = headerRange(view.state.doc);
  if (range) view.dispatch({ effects: foldEffect.of(range) });
}
