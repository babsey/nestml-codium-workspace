// The "Open…" dialog (a saved model and one of its versions) and the "Library…" dialog (an NESTML library model).
// What happens with the choice is up to the host: it asks about unsaved changes and loads the text.

import type { Backend } from "./api";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function option(value: string, text: string): HTMLOptionElement {
  const o = document.createElement("option");
  o.value = value;
  o.textContent = text; // textContent: model ids are user data
  return o;
}

export class Dialogs {
  private readonly open = $<HTMLDialogElement>("open-dialog");
  private readonly modelSelect = $<HTMLSelectElement>("open-model");
  private readonly versionSelect = $<HTMLSelectElement>("open-version");
  private readonly library = $<HTMLDialogElement>("library-dialog");
  private readonly librarySelect = $<HTMLSelectElement>("library-model");

  constructor(
    private readonly backend: Backend,
    private readonly status: (message: string) => void,
    private readonly currentId: () => string | null,
    private readonly openVersion: (id: string, version: number) => void,
    private readonly loadLibrary: (kind: string, name: string) => void,
  ) {
    const fail = (what: string) => (e: Error) => status(`${what} failed: ${e.message}`);
    this.modelSelect.onchange = () => void this.fillVersions().catch(fail("open"));
    $("open").onclick = () => void this.showOpen().catch(fail("open"));
    $("open-confirm").onclick = () => {
      this.open.close();
      this.openVersion(this.modelSelect.value, Number(this.versionSelect.value));
    };
    $("open-cancel").onclick = () => this.open.close();
    $("library").onclick = () => void this.showLibrary().catch(fail("library"));
    $("library-confirm").onclick = () => {
      this.library.close();
      const [kind, name] = this.librarySelect.value.split("/");
      this.loadLibrary(kind, name);
    };
    $("library-cancel").onclick = () => this.library.close();
  }

  private async fillVersions(): Promise<void> {
    this.versionSelect.replaceChildren();
    if (!this.modelSelect.value) return;
    const versions = await this.backend.history(this.modelSelect.value);
    for (const v of [...versions].reverse())
      this.versionSelect.append(option(String(v.version), `v${v.version}${v.validated ? " ✓" : ""}`));
  }

  private async showOpen(): Promise<void> {
    const models = await this.backend.models();
    if (!models.length) {
      this.status("no saved models yet");
      return;
    }
    this.modelSelect.replaceChildren(...models.map((m) => option(m.id, m.id)));
    const id = this.currentId();
    if (id && models.some((m) => m.id === id)) this.modelSelect.value = id;
    await this.fillVersions();
    this.open.showModal();
  }

  private async showLibrary(): Promise<void> {
    const items = await this.backend.library();
    if (!items.length) {
      this.status("library is empty: run `nestml-fetch-models` to download the NESTML models");
      return;
    }
    this.librarySelect.replaceChildren();
    for (const kind of [...new Set(items.map((i) => i.kind))]) {
      const group = document.createElement("optgroup");
      group.label = kind;
      for (const i of items.filter((x) => x.kind === kind)) group.append(option(`${kind}/${i.name}`, i.name));
      this.librarySelect.append(group);
    }
    this.library.showModal();
  }
}
