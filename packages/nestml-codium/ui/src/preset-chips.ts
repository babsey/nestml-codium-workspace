// The presets of the model as chips in the bar of the Characterisation tab: a click writes the values of the preset
// into the model (one history step) and runs the figures again for them. The chip whose values the text has is pressed.
// Saving and deleting is the Parameters tab's. Nothing is shown for a model without presets. Names: textContent only.

import type { Backend, Preset } from "./api";
import { el } from "./dom";
import { matches } from "./presets-model";
import { applyPreset, type PresetsHost } from "./presets-bar";

export interface ChipsHost extends Pick<PresetsHost, "modelId" | "text" | "rows" | "apply" | "readOnly" | "status"> {
  applied(): void; // a preset changed the text
}

export class PresetChips {
  private presets: Preset[] = [];
  private model: string | null = null;
  private token = 0; // a list that arrives after another model was opened is ignored

  constructor(
    private readonly root: HTMLElement,
    private readonly backend: Pick<Backend, "presets">,
    private readonly host: ChipsHost,
  ) {
    this.draw();
  }

  /** Another model was opened, or presets were saved or deleted: read them. */
  async load(): Promise<void> {
    const id = this.host.modelId();
    const mine = ++this.token;
    this.model = id;
    let presets: Preset[] = [];
    try {
      presets = id ? await this.backend.presets(id) : [];
    } catch (e) {
      if (mine === this.token) this.host.status(`presets: ${(e as Error).message}`);
    }
    if (mine !== this.token) return;
    this.presets = presets;
    this.draw();
  }

  /** The text changed: another chip may be the one pressed. */
  update(): void {
    if (this.host.modelId() !== this.model) {
      void this.load(); // a new or library text: the chips of the model before are not its own
      return;
    }
    this.draw();
  }

  private draw(): void {
    const rows = this.presets.length ? this.host.rows() : [];
    const focused = this.root.contains(document.activeElement)
      ? (document.activeElement as HTMLElement).textContent
      : null;
    this.root.hidden = !this.presets.length;
    this.root.replaceChildren(
      ...this.presets.map((preset) => {
        const chip = el("button", "preset-chip", preset.name);
        chip.type = "button";
        chip.setAttribute("aria-pressed", String(matches(rows, preset)));
        chip.disabled = this.host.readOnly();
        chip.title = this.host.readOnly()
          ? "This version is read-only"
          : `Use the preset ${preset.name} and run the figures for it`;
        chip.addEventListener("click", () => this.use(preset));
        return chip;
      }),
    );
    if (focused) [...this.root.querySelectorAll("button")].find((b) => b.textContent === focused)?.focus();
  }

  private use(preset: Preset): void {
    if (this.host.readOnly()) return;
    const changed = applyPreset(this.host, preset);
    this.draw();
    if (changed) this.host.applied(); // the same values make nothing again
  }
}
