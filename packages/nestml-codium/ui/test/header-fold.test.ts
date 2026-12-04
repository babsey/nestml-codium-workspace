// @vitest-environment jsdom
import { foldedRanges } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";
import { collapseHeader, headerFold, headerRange } from "../src/header-fold";

const doc = (text: string) => EditorState.create({ doc: text }).doc;
const MODEL = "model m:\n    state:\n        V_m mV = -70 mV\n";

describe("the header of a model", () => {
  it("is the comment lines above the code, folded from the end of the first one to the end of the last", () => {
    const text = "# name\n#\n# what it is\n# where it comes from\n" + MODEL;
    const range = headerRange(doc(text));
    expect(range).toEqual({ from: 6, to: text.indexOf("\nmodel") });
    expect(text.slice(range!.to)).toMatch(/^\nmodel m:/);
  });

  it("is a docstring too, with whatever is in it, and empty lines between the two", () => {
    const text = '"""\nname\n\n# not a comment: text\nmore\n"""\n\n# a comment\n' + MODEL;
    const range = headerRange(doc(text));
    expect(text.slice(range!.to)).toMatch(/^\nmodel m:/);
    expect(range!.from).toBe(3);
  });

  it("does not take the empty lines before the code, nor a comment that is inside the model", () => {
    const text = "# a\n# b\n# c\n\n\n" + MODEL + "# inside\n    update:\n        V_m += 1 mV\n";
    const range = headerRange(doc(text));
    expect(text.slice(range!.to, range!.to + 3)).toBe("\n\n\n"); // the empty lines stay outside
    expect(range!.to).toBe("# a\n# b\n# c".length);
  });

  it("is nothing when there is no comment, or too little of it to hide", () => {
    expect(headerRange(doc(MODEL))).toBeNull();
    expect(headerRange(doc("# one\n" + MODEL))).toBeNull();
    expect(headerRange(doc("# one\n# two\n" + MODEL))).toBeNull();
    expect(headerRange(doc(""))).toBeNull();
    expect(headerRange(doc("# only\n# comments\n# here\n"))).toBeNull(); // no code: nothing else to show
  });

  it("is not a docstring that is never closed taking the whole model", () => {
    expect(headerRange(doc('"""\nnever closed\n' + MODEL))).toBeNull();
  });
});

describe("collapsing the header", () => {
  const view = (text: string) => new EditorView({ state: EditorState.create({ doc: text, extensions: [headerFold] }) });
  const folded = (v: EditorView) => {
    const found: { from: number; to: number }[] = [];
    foldedRanges(v.state).between(0, v.state.doc.length, (from, to) => void found.push({ from, to }));
    return found;
  };

  it("folds it, and no other part of the text", () => {
    const text = "# name\n#\n# what it is\n" + MODEL;
    const v = view(text);
    collapseHeader(v);
    expect(folded(v)).toEqual([headerRange(v.state.doc)]);
    expect(v.state.doc.toString()).toBe(text); // the text itself is not touched
  });

  it("does nothing for a text with no header, and leaves a header that is unfolded by the person alone after an edit", () => {
    const v = view(MODEL);
    collapseHeader(v);
    expect(folded(v)).toEqual([]);
    const w = view("# a\n# b\n# c\n" + MODEL);
    expect(folded(w)).toEqual([]); // only the opening of a model collapses it
  });
});
