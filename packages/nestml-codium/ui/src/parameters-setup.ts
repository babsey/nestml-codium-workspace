// The Parameters tab put together: the rows to edit (`parameters-panel`) and the bar of presets above them (split from
// `main.ts`).

import { isolateHistory } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";
import type { Backend } from "./api";
import { parameterRows, stateRows } from "./parameters-model";
import { ParametersPanel } from "./parameters-panel";
import { PresetChips } from "./preset-chips";
import { PresetsBar } from "./presets-bar";

export interface ParametersDeps {
  view: EditorView;
  backend: Pick<Backend, "presets" | "savePreset" | "deletePreset">;
  modelId: () => string | null; // the model of the workspace that is open (null: not saved)
  readOnly: () => boolean;
  status: (message: string) => void;
  chips?: { root: HTMLElement; applied: () => void }; // the presets as chips elsewhere (the Characterisation tab)
}

export class ParametersView {
  private readonly panel: ParametersPanel;
  private readonly presets: PresetsBar;
  private readonly chips: PresetChips | null;

  constructor(root: HTMLElement, bar: HTMLElement, deps: ParametersDeps) {
    const { view } = deps;
    const text = () => view.state.doc.toString();
    const replace = (changes: { line: number; text: string }[], alone = false) =>
      view.dispatch({
        changes: changes.map((c) => {
          const line = view.state.doc.line(c.line + 1);
          return { from: line.from, to: line.to, insert: c.text };
        }),
        // a preset is a step of its own in the history: quick edits are otherwise merged, and one undo took more
        annotations: alone ? isolateHistory.of("full") : [],
      });
    this.panel = new ParametersPanel(
      root,
      { text, readOnly: deps.readOnly, replaceLine: (n, t) => replace([{ line: n, text: t }]) },
      (t) => [
        { title: "Parameters", rows: parameterRows(t) },
        { title: "State", rows: stateRows(t) },
      ],
    );
    const host = {
      modelId: deps.modelId,
      text,
      rows: () => parameterRows(text()),
      apply: (changes: { line: number; text: string }[]) => replace(changes, true),
      readOnly: deps.readOnly,
      status: deps.status,
    };
    this.presets = new PresetsBar(bar, deps.backend, { ...host, changed: () => void this.chips?.load() });
    this.chips = deps.chips
      ? new PresetChips(deps.chips.root, deps.backend, { ...host, applied: deps.chips.applied })
      : null;
  }

  /** The text, or what is shown, changed. */
  refresh(): void {
    this.panel.refresh();
    this.presets.update();
    this.chips?.update();
  }

  /** Another model was opened or saved. */
  load(): void {
    void this.presets.load();
    void this.chips?.load();
    this.refresh();
  }
}
