// The models in the editor: which one is open (and at which version), what the saved text is, and how to open, save,
// create and load a model. The route (the URL path, navigation.ts) says what is shown: asking to open something
// changes the route, and the route's listener loads it, so a link, the back button and a reload all work. Models open
// in tabs (tab-controller.ts); leaving a model with unsaved text keeps the text in its tab.

import { forceLinting } from "@codemirror/lint";
import type { EditorView } from "@codemirror/view";
import { ApiError, Backend, ModelInfo, VersionInfo } from "./api";
import { icon } from "./icons";
import { MODEL_ID, STATE_TITLE, ModelState, versionState } from "./model-state";
import { PathNavigation, Route } from "./navigation";
import { TabController } from "./tab-controller";
import type { Current } from "./version-bar";

export const TEMPLATE = "model my_neuron:\n    state:\n        V_m mV = -70 mV\n\n    update:\n        V_m += 1 mV\n";
const DISCARD = "Discard unsaved changes?";

export interface DocumentsDeps {
  backend: Backend;
  view: EditorView;
  nav: PathNavigation;
  status: (message: string) => void;
  modelId: HTMLInputElement;
  tabStrip: HTMLElement;
  modelList: HTMLElement;
  /** A model was loaded or saved: redraw what depends on its versions. */
  after: () => Promise<void>;
}

export class Documents {
  current: Current | null = null;
  baseline: string; // text as last loaded or saved; differs => unsaved changes
  readonly tabs: TabController;
  private asked = false; // the user already agreed to lose the unsaved text for the route being loaded
  private seq = 0;
  private lastDirty = false;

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
  }

  text(): string {
    return this.d.view.state.doc.toString();
  }

  isDirty(): boolean {
    return this.text() !== this.baseline;
  }

  /** The text changed: the dot of the tab follows. */
  noteEdit(): void {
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
      this.current = { id: doc.id, version: doc.version };
      this.baseline = doc.code;
      this.setText(draft ?? doc.code);
      this.d.modelId.value = doc.id;
      this.d.nav.replace({ id: doc.id, version: pinned ? doc.version : null });
      this.d.status(
        draft === null ? `${doc.id} v${doc.version}` : `${doc.id} v${doc.version} (unsaved changes restored)`,
      );
      forceLinting(this.d.view);
      await this.d.after();
      await this.drawModels(models);
      this.lastDirty = this.isDirty();
      this.tabs.render();
    } catch (e) {
      this.d.status(`open failed: ${(e as Error).message}`);
    }
  }

  async save(): Promise<void> {
    const id = this.d.modelId.value.trim();
    this.d.modelId.toggleAttribute("aria-invalid", !MODEL_ID.test(id));
    if (!MODEL_ID.test(id)) {
      this.d.status("invalid model name: start with a letter, then letters, digits and _ (up to 64)");
      return;
    }
    try {
      const base = this.current && this.current.id === id ? this.current.version : undefined;
      const saved = await this.d.backend.save(id, this.text(), base);
      this.current = saved;
      this.baseline = this.text();
      this.tabs.saved(saved.id, saved.version);
      this.d.nav.replace({ id: saved.id, version: null });
      this.d.status(`saved ${saved.id} v${saved.version}`);
      await this.refreshModels();
      await this.d.after();
      this.lastDirty = false;
      this.tabs.render();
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
  }

  async refreshModels(): Promise<void> {
    const models = await this.d.backend.models();
    this.tabs.prune(models.map((m) => m.id));
    await this.drawModels(models);
  }

  /** The models, each with the state of its newest version; the open model also lists its versions. */
  private async drawModels(models: ModelInfo[]): Promise<void> {
    const open = this.current;
    const history = open && models.some((m) => m.id === open.id) ? await this.versionsOf(open.id) : [];
    const rows: HTMLElement[] = [];
    for (const m of models) {
      const li = this.row(`${m.id} (v${m.latest})`, versionState(m.latest, m.latest, m.validated));
      if (open?.id === m.id) li.setAttribute("aria-current", "true");
      li.onclick = () => this.request(m.id);
      rows.push(li);
      if (open?.id !== m.id) continue;
      for (const v of [...history].reverse()) {
        const row = this.row(`v${v.version}`, versionState(v.version, m.latest, v.validated), "version");
        if (v.version === open.version) row.setAttribute("aria-current", "true");
        row.onclick = () => this.request(m.id, v.version === m.latest ? null : v.version);
        rows.push(row);
      }
    }
    this.d.modelList.replaceChildren(...rows);
  }

  private async versionsOf(id: string): Promise<VersionInfo[]> {
    try {
      return await this.d.backend.history(id);
    } catch {
      return []; // the list is a courtesy: the models still show
    }
  }

  /** A row of the list: the state as an icon (named by its title; the text stays the model's), then the text. */
  private row(text: string, state: ModelState, className = ""): HTMLElement {
    const li = document.createElement("li");
    li.className = className;
    const mark = document.createElement("span");
    mark.className = `state ${state}`;
    mark.setAttribute("role", "img");
    mark.title = STATE_TITLE[state];
    mark.setAttribute("aria-label", state);
    mark.append(icon(`state-${state}`));
    li.append(mark, text);
    return li;
  }
}
