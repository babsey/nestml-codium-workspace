// The bar at the top of the Parameters tab: a list of the saved presets of the model (choosing one writes its values into
// the text, as one edit that undo takes back), Save… to keep the current values under a name, and Delete. Presets
// belong to a model of the workspace (an unsaved text has none). Names are the user's and the server's: textContent only.

import { ApiError, type Backend, type Preset } from "./api";
import { el } from "./dom";
import { icon } from "./icons";
import type { ParameterRow } from "./parameters-model";
import { applicationOf, matches, presetValues } from "./presets-model";

export interface PresetsHost {
  modelId(): string | null; // the model of the workspace that is open (null: not saved)
  text(): string;
  rows(): ParameterRow[]; // the parameters of the text
  apply(changes: { line: number; text: string }[]): void; // as one edit
  readOnly(): boolean;
  status(message: string): void;
  changed?: () => void; // a preset was saved or deleted
  ask?: (message: string, value: string) => string | null; // window.prompt
  confirm?: (message: string) => boolean;
}

/** Write the values of *preset* into the text and say what was done; true when the text changed. */
export function applyPreset(host: Pick<PresetsHost, "text" | "rows" | "apply" | "status">, preset: Preset): boolean {
  const done = applicationOf(host.text(), host.rows(), preset);
  if (done.changes.length) host.apply(done.changes);
  const left = done.missing.length ? ` (not in this model: ${done.missing.join(", ")})` : "";
  host.status(`preset ${preset.name}: ${done.applied} value${done.applied === 1 ? "" : "s"}${left}`);
  return done.changes.length > 0;
}

export class PresetsBar {
  private readonly pick = el("select", "preset-pick");
  private readonly save = el("button", "preset-btn", "Save…");
  private readonly remove = el("button", "preset-btn preset-delete"); // a bin: the name needs the room
  private presets: Preset[] = [];
  private model: string | null = null; // the model the presets are of
  private chosen = ""; // the preset last applied or saved: what Delete removes when the values were edited since
  private token = 0; // a list that arrives after another model was opened is ignored

  constructor(
    root: HTMLElement,
    private readonly backend: Pick<Backend, "presets" | "savePreset" | "deletePreset">,
    private readonly host: PresetsHost,
  ) {
    this.pick.setAttribute("aria-label", "Parameter preset");
    this.save.type = "button";
    this.save.title = "Keep the parameter values as a preset of this model";
    this.remove.type = "button";
    this.remove.setAttribute("aria-label", "Delete preset");
    this.remove.append(icon("bin"));
    this.pick.addEventListener("change", () => this.use(this.pick.value));
    this.save.addEventListener("click", () => void this.keep());
    this.remove.addEventListener("click", () => void this.drop());
    root.replaceChildren(this.pick, this.save, this.remove);
    this.draw();
  }

  /** Another model was opened (or saved): read its presets. */
  async load(): Promise<void> {
    const id = this.host.modelId();
    const mine = ++this.token;
    if (id !== this.model) this.chosen = "";
    this.model = id;
    let presets: Preset[] = [];
    try {
      presets = id ? await this.backend.presets(id) : [];
    } catch (e) {
      if (mine === this.token) this.host.status(`presets: ${(e as Error).message}`);
    }
    if (mine !== this.token) return;
    this.presets = presets;
    this.update();
  }

  /** The text changed: show the preset whose values these are, if any. */
  update(): void {
    // a new or a library text has no model of the workspace: the list of the model before is not its own
    if (this.host.modelId() !== this.model) {
      void this.load();
      return;
    }
    const rows = this.host.rows();
    const match =
      this.presets.find((p) => p.name === this.chosen && matches(rows, p)) ??
      this.presets.find((p) => matches(rows, p));
    if (match) this.chosen = match.name;
    this.draw(match?.name ?? "");
  }

  private draw(selected = ""): void {
    const empty = !this.model ? "Presets: save the model first" : this.presets.length ? "Presets…" : "No presets yet";
    const first = el("option", "", empty);
    first.value = "";
    this.pick.replaceChildren(
      first,
      ...this.presets.map((p) => {
        const option = el("option", "", p.name);
        option.value = p.name;
        return option;
      }),
    );
    this.pick.value = selected;
    this.pick.disabled = !this.model || !this.presets.length || this.host.readOnly();
    this.save.disabled = !this.model || !this.host.rows().some((r) => r.editable);
    const target = this.target();
    this.remove.disabled = !target;
    this.remove.title = target ? `Delete the preset ${target}` : "Choose a preset to delete it";
  }

  private target(): string {
    const name = this.pick.value || this.chosen;
    return this.presets.some((p) => p.name === name) ? name : "";
  }

  private use(name: string): void {
    const preset = this.presets.find((p) => p.name === name);
    if (!preset || this.host.readOnly()) return;
    this.chosen = name;
    applyPreset(this.host, preset);
    this.update();
  }

  private async keep(): Promise<void> {
    const id = this.model;
    const values = presetValues(this.host.rows());
    if (!id || !Object.keys(values).length) return;
    const ask = this.host.ask ?? ((m: string, v: string) => window.prompt(m, v));
    const name = ask("Name of the preset", this.target())?.trim();
    if (!name) return;
    try {
      try {
        await this.backend.savePreset(id, name, values);
      } catch (e) {
        if (!(e instanceof ApiError) || e.kind !== "conflict") throw e;
        const sure = this.host.confirm ?? ((m: string) => window.confirm(m));
        if (!sure(`Replace the preset ${name}?`)) return;
        await this.backend.savePreset(id, name, values, true);
      }
      this.chosen = name;
      this.host.status(`preset ${name} saved`);
      this.host.changed?.();
    } catch (e) {
      this.host.status(`preset not saved: ${(e as Error).message}`);
    }
    await this.load();
  }

  private async drop(): Promise<void> {
    const id = this.model;
    const name = this.target();
    const sure = this.host.confirm ?? ((m: string) => window.confirm(m));
    if (!id || !name || !sure(`Delete the preset ${name}? It is moved to the .trash folder of the workspace.`)) return;
    try {
      await this.backend.deletePreset(id, name);
      this.chosen = "";
      this.host.status(`preset ${name} deleted`);
      this.host.changed?.();
    } catch (e) {
      this.host.status(`preset not deleted: ${(e as Error).message}`);
    }
    await this.load();
  }
}
