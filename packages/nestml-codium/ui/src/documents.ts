// The models in the editor: which one is open (and at which version), what the saved text is, and how to open, save,
// create and load a model. The route (the URL path, navigation.ts) says what is shown: asking to open something
// changes the route, and the route's listener loads it, so a link, the back button and a reload all work. Models open
// in tabs (tab-controller.ts); leaving a model with unsaved text keeps the text in its tab.

import { forceLinting } from "@codemirror/lint";
import type { EditorView } from "@codemirror/view";
import { ApiError, Backend, ModelInfo, VersionInfo } from "./api";
import { collapseHeader } from "./header-fold";
import { ModelListHandlers, ModelRow, fileName, listKey, renderModelList } from "./model-list";
import { MODEL_ID, versionState } from "./model-state";
import { PathNavigation, Route, sameRoute } from "./navigation";
import { TabController } from "./tab-controller";
import { saveState, savesInPlace } from "./save-state";
import type { Current } from "./version-bar";

export const TEMPLATE = "model my_neuron:\n    state:\n        V_m mV = -70 mV\n\n    update:\n        V_m += 1 mV\n";
const DISCARD = "Discard unsaved changes?";

export interface DocumentsDeps {
  backend: Backend;
  view: EditorView;
  nav: PathNavigation;
  /** The line under the editor; *model* is for tests and tools (`data-model`), what the line is about, not shown. */
  status: (message: string, model?: string) => void;
  modelId: HTMLInputElement;
  tabStrip: HTMLElement;
  modelList: HTMLElement;
  /** A model was loaded or saved: redraw what depends on its versions. */
  after: () => Promise<void>;
  saveButton: HTMLButtonElement;
  newVersionButton: HTMLButtonElement;
  /** An older version is open (read-only). */
  readOnly: () => boolean;
}

export class Documents {
  current: Current | null = null;
  baseline: string; // text as last loaded or saved; differs => unsaved changes
  readonly tabs: TabController;
  private asked = false; // the user already agreed to lose the unsaved text for the route being loaded
  private seq = 0;
  private lastDirty = false;
  private readonly unfolded = new Set<string>(); // the folders of the model list that are open
  private readonly versions = new Map<string, VersionInfo[]>(); // what is known of their versions
  private models: ModelInfo[] = [];

  constructor(private readonly d: DocumentsDeps) {
    this.baseline = this.text();
    this.tabs = new TabController(d.tabStrip, {
      go: (id, version) => this.go({ id, version }),
      confirmDiscard: (message) => confirm(message),
      shown: () => (this.current ? { id: this.current.id, dirty: this.isDirty() } : null),
      discardShown: () => (this.baseline = this.text()),
      empty: () => this.newModel(),
    });
    d.nav.onChange(() => this.load(d.nav.current()));
    d.modelList.addEventListener("keydown", (e) =>
      listKey(d.modelList, e, this.listHandlers, (id) => this.unfolded.has(id)),
    );
  }

  private readonly listHandlers: ModelListHandlers = {
    toggle: (id) => {
      if (this.unfolded.has(id)) this.unfolded.delete(id);
      else this.unfolded.add(id);
      void this.drawModels(this.models);
    },
    open: (id, version) => this.request(id, version),
    remove: (id, version) => void this.remove(id, version),
  };

  text(): string {
    return this.d.view.state.doc.toString();
  }

  isDirty(): boolean {
    return this.text() !== this.baseline;
  }

  /** The text changed: the dot of the tab follows. */
  noteEdit(): void {
    this.syncButtons();
    if (this.isDirty() === this.lastDirty) return;
    this.lastDirty = this.isDirty();
    this.tabs.render();
  }

  /** Start: show the route of the address, if it names a model. */
  async start(): Promise<void> {
    const route = this.d.nav.current();
    await this.refreshModels();
    if (route.id) await this.load(route).catch((e: Error) => this.d.status(`open failed: ${e.message}`));
    else this.tabs.render();
  }

  /** Open a model (a version, or the latest): asks first when that would lose unsaved text. */
  request(id: string, version: number | null = null): void {
    if (this.isDirty() && (this.current === null || this.current.id === id) && !confirm(DISCARD)) return;
    this.go({ id, version });
  }

  /** Show a route, also when it is the one in the address (the text behind it changed: it is loaded again). */
  private show(route: Route): void {
    if (!sameRoute(route, this.d.nav.current())) return this.go(route);
    this.asked = true;
    void this.load(route); // reads `asked` before it waits for anything
    this.asked = false;
  }

  private go(route: Route): void {
    this.asked = true;
    this.d.nav.go(route);
    this.asked = false;
  }

  private async load(route: Route): Promise<void> {
    if (!route.id) return;
    const asked = this.asked;
    const here = this.current;
    if (!asked && this.isDirty() && (here === null || here.id === route.id) && !confirm(DISCARD)) {
      this.d.nav.replace(here ? { id: here.id, version: null } : { id: null, version: null }); // the back button was refused
      return;
    }
    const seq = ++this.seq;
    try {
      const [doc, models] = await Promise.all([
        this.d.backend.model(route.id, route.version ?? undefined),
        this.d.backend.models(),
      ]);
      if (seq !== this.seq) return;
      if (here && here.id !== doc.id) this.tabs.leave(here.id, this.isDirty() ? this.text() : null);
      const latest = models.find((m) => m.id === doc.id)?.latest ?? doc.version;
      const pinned = doc.version < latest;
      const draft = this.tabs.arrive(doc.id, doc.version, pinned);
      this.current = { id: doc.id, version: doc.version, hash: doc.hash };
      this.unfold(doc.id);
      this.baseline = doc.code;
      this.setText(draft ?? doc.code);
      this.d.modelId.value = doc.id;
      this.d.nav.replace({ id: doc.id, version: pinned ? doc.version : null });
      this.d.status(draft === null ? "opened" : "opened (unsaved changes restored)", `${doc.id} v${doc.version}`);
      forceLinting(this.d.view);
      await this.d.after();
      await this.drawModels(models);
      this.lastDirty = this.isDirty();
      this.tabs.render();
      this.syncButtons();
    } catch (e) {
      this.d.status(`open failed: ${(e as Error).message}`);
    }
  }

  private facts() {
    const name = this.d.modelId.value.trim();
    const here = this.current;
    return {
      saved: here !== null,
      readOnly: this.d.readOnly(),
      dirty: this.isDirty(),
      renamed: here !== null && here.id !== name,
    };
  }

  /** Save is on while there is something to save, New version while there is a version to build on (save-state.ts). */
  syncButtons(): void {
    const state = saveState(this.facts());
    this.d.saveButton.disabled = !state.save;
    this.d.newVersionButton.disabled = !state.newVersion;
  }

  /**
   * Save: rewrite the open (newest) version in place, as nest-codium does; the server refuses when the file is not the
   * text the page loaded or a newer version exists. *asNewVersion* (the New version button) makes the next version.
   */
  async save(asNewVersion = false): Promise<void> {
    const state = saveState(this.facts());
    if (!(asNewVersion ? state.newVersion : state.save)) return; // nothing to save, or a read-only version
    const id = this.d.modelId.value.trim();
    this.d.modelId.toggleAttribute("aria-invalid", !MODEL_ID.test(id));
    if (!MODEL_ID.test(id)) {
      this.d.status("invalid model name: start with a letter, then letters, digits and _ (up to 64)");
      return;
    }
    const here = this.current;
    const same = here !== null && here.id === id;
    const inPlace = savesInPlace({ saved: here !== null, renamed: !same, hasHash: !!here?.hash, asNewVersion });
    try {
      const saved = await this.d.backend.save(
        id,
        this.text(),
        same ? here.version : undefined,
        inPlace ? (here?.hash ?? undefined) : undefined,
      );
      this.current = saved;
      this.baseline = this.text();
      this.tabs.saved(saved.id, saved.version);
      this.unfold(saved.id);
      this.d.nav.replace({ id: saved.id, version: null });
      this.d.status("saved", `${saved.id} v${saved.version}`);
      await this.refreshModels();
      await this.d.after();
      this.lastDirty = false;
      this.tabs.render();
      this.syncButtons();
    } catch (e) {
      this.d.status(
        e instanceof ApiError && e.kind === "conflict"
          ? `conflict: ${e.message}`
          : `save failed: ${(e as Error).message}`,
      );
    }
  }

  /** A model that is not in the workspace yet: Save creates a version without a base to conflict with. */
  private scratch(text: string, baseline: string, name: string, message: string): void {
    this.current = null;
    this.baseline = baseline;
    this.setText(text);
    this.d.modelId.value = name;
    this.d.nav.replace({ id: null, version: null });
    this.d.status(message);
    forceLinting(this.d.view);
    this.lastDirty = this.isDirty();
    this.syncButtons();
    void this.d.after().then(() => this.tabs.render());
  }

  newModel(): void {
    if (this.isDirty() && !confirm(DISCARD)) return;
    this.scratch(TEMPLATE, TEMPLATE, "my_neuron", "new model (not saved yet)");
  }

  async loadFromLibrary(kind: string, name: string): Promise<void> {
    if (this.isDirty() && !confirm(DISCARD)) return;
    const model = await this.d.backend.libraryModel(kind, name);
    this.scratch(
      model.code,
      "",
      model.name, // never saved: leaving it asks first
      `loaded ${kind}/${name} from the library (not saved yet)`,
    );
  }

  private setText(text: string): void {
    const view = this.d.view;
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
    collapseHeader(view); // the comments above the code start collapsed
  }

  async refreshModels(): Promise<void> {
    const models = await this.d.backend.models();
    this.tabs.prune(models.map((m) => m.id));
    await this.drawModels(models);
  }

  /** Delete a version, or a model with all its versions, after asking. It goes to the workspace's trash folder. */
  async remove(id: string, version: number | null): Promise<void> {
    const here = this.current;
    const shown = here?.id === id && (version === null || here.version === version);
    const what = version === null ? `the model ${id} with all its versions` : fileName(id, version);
    const lost = shown && this.isDirty() ? " The unsaved changes in the editor are lost." : "";
    if (!confirm(`Delete ${what}? It is moved to the .trash folder of the workspace.${lost}`)) return;
    try {
      await this.d.backend.remove(id, version ?? undefined);
    } catch (e) {
      this.d.status(`delete failed: ${(e as Error).message}`);
      return;
    }
    this.versions.delete(id);
    const models = await this.d.backend.models();
    const left = models.find((m) => m.id === id) ?? null;
    if (!left) this.unfolded.delete(id);
    const next = this.tabs.deleted(id, left ? version : null, left?.latest ?? null);
    this.d.status("deleted", what);
    if (!shown) {
      await this.refreshModels();
      this.tabs.render();
      return;
    }
    this.baseline = this.text(); // given up: the next load must keep nothing of it
    if (left) this.show({ id, version: null });
    else if (next)
      this.show({ id: next, version: this.tabs.open.get(next)?.pinned ? this.tabs.open.get(next)!.version : null });
    else {
      await this.refreshModels();
      this.newModel();
    }
  }

  /** The model's folder opens and its versions are read again (a new one may have been saved). */
  private unfold(id: string): void {
    this.unfolded.add(id);
    this.versions.delete(id);
  }

  /** The model list: a folder per model, open ones with their versions. */
  private async drawModels(models: ModelInfo[]): Promise<void> {
    this.models = models;
    const here = this.current;
    for (const m of models) {
      if (this.unfolded.has(m.id) && !this.versions.has(m.id)) await this.readVersions(m.id);
    }
    const rows: ModelRow[] = models.map((m) => {
      const versions = this.versions.get(m.id);
      return {
        id: m.id,
        latest: m.latest,
        state: versionState(m.latest, m.latest, m.validated),
        selected: here?.id === m.id,
        open: this.unfolded.has(m.id),
        versions: versions
          ? versions.map((v) => ({
              version: v.version,
              state: versionState(v.version, m.latest, v.validated),
              selected: here?.id === m.id && here.version === v.version,
            }))
          : null,
      };
    });
    renderModelList(this.d.modelList, rows, this.listHandlers);
    this.d.modelList.parentElement
      ?.querySelector<HTMLElement>("#models-empty")
      ?.toggleAttribute("hidden", rows.length > 0);
  }

  private async readVersions(id: string): Promise<void> {
    try {
      this.versions.set(id, await this.d.backend.history(id));
    } catch {
      this.versions.set(id, []); // the list is a courtesy: the models still show
    }
  }
}
