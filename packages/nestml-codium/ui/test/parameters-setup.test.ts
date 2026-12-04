// @vitest-environment jsdom
import { history, undo } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { describe, expect, it, vi } from "vitest";
import { ParametersView } from "../src/parameters-setup";

const TEXT = "model m:\n    parameters:\n        tau_m ms = 10 ms\n        C_m pF = 250 pF\n";

describe("the parameters tab put together", () => {
  it("applies a preset as one step of its own in the history: one undo takes back the preset and no more", async () => {
    const view = new EditorView({ state: EditorState.create({ doc: TEXT, extensions: [history()] }) });
    const root = document.createElement("div");
    const bar = document.createElement("div");
    const backend = {
      presets: vi.fn(async () => [{ name: "p", values: { tau_m: "30 ms", C_m: "300 pF" } }]),
      savePreset: vi.fn(),
      deletePreset: vi.fn(),
    };
    const parameters = new ParametersView(root, bar, {
      view,
      backend,
      modelId: () => "m",
      readOnly: () => false,
      status: () => {},
    });
    parameters.load();
    for (let i = 0; i < 5; i++) await Promise.resolve();
    view.dispatch({ changes: { from: 0, to: 0, insert: "# a note\n" } }); // an edit just before: not to be merged with
    const before = view.state.doc.toString();
    const pick = bar.querySelector("select")!;
    pick.value = "p";
    pick.dispatchEvent(new Event("change"));
    expect(view.state.doc.toString()).toContain("tau_m ms = 30 ms");
    expect(view.state.doc.toString()).toContain("C_m pF = 300 pF");
    undo(view);
    expect(view.state.doc.toString()).toBe(before); // both values back, the note still there
    view.destroy(); // jsdom cannot measure text: no measurement left for after the test
  });
});
