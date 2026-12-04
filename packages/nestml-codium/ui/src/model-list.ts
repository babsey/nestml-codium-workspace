// The models as a tree like a file explorer (nest-codium's script list): each model is a folder that opens to its
// versions, which are files named `<id>_v<N>.nestml`. A folder only opens and closes; a file opens that version. Each
// row shows the state of its version as an icon; a closed folder shows its newest version's number and state, an open one
// leaves them to its files. Up and Down move between rows, Right opens a folder, Left closes it
// (or goes to the folder from a file). Names are server data: set with textContent only.

import { icon } from "./icons";
import { STATE_TITLE, ModelState } from "./model-state";

export interface VersionRow {
  version: number;
  state: ModelState;
  selected: boolean;
}

export interface ModelRow {
  id: string;
  latest: number;
  state: ModelState; // of the newest version
  selected: boolean; // the model on the screen
  open: boolean;
  versions: VersionRow[] | null; // null while they are not known
}

export interface ModelListHandlers {
  toggle(id: string): void;
  /** A file was chosen: *version* is null for the newest. */
  open(id: string, version: number | null): void;
  /** The bin of a model (version null: with all its versions) or of one version was pressed: the host asks. */
  remove(id: string, version: number | null): void;
}

const span = (className: string, text: string): HTMLElement => {
  const el = document.createElement("span");
  el.className = className;
  el.textContent = text;
  return el;
};

function stateMark(state: ModelState): HTMLElement {
  const mark = span("state " + state, "");
  mark.setAttribute("role", "img");
  mark.setAttribute("aria-label", state);
  mark.title = STATE_TITLE[state];
  mark.append(icon(`state-${state}`));
  return mark;
}

function button(className: string, label: string): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = className;
  b.title = label;
  return b;
}

/** The bin at the end of a row: it shows on hover and focus. */
function bin(title: string, onClick: () => void): HTMLButtonElement {
  const b = button("remove", title);
  b.tabIndex = -1;
  b.setAttribute("aria-label", title);
  b.append(icon("bin"));
  b.addEventListener("click", onClick);
  return b;
}

export const fileName = (id: string, version: number): string => `${id}_v${version}.nestml`;

export function renderModelList(tree: HTMLElement, rows: ModelRow[], h: ModelListHandlers): void {
  const active = tree.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
  const { id, version } = active?.dataset ?? {};
  tree.replaceChildren(...rows.map((row) => model(row, h)));
  if (!id) return; // the focus was not in the list; if it was, it goes back to the same row
  for (const b of tree.querySelectorAll<HTMLButtonElement>("button.label")) {
    if (b.dataset.id === id && b.dataset.version === version) b.focus();
  }
}

function model(m: ModelRow, h: ModelListHandlers): HTMLElement {
  const li = document.createElement("li");
  li.setAttribute("role", "treeitem");
  li.setAttribute("aria-expanded", String(m.open));
  if (m.selected) li.setAttribute("aria-selected", "true");
  const row = document.createElement("div");
  row.className = `row${m.selected && !m.versions?.some((v) => v.selected) ? " current" : ""}`;
  const toggle = button("toggle", `${m.open ? "Close" : "Open"} ${m.id}`);
  toggle.tabIndex = -1;
  toggle.setAttribute("aria-expanded", String(m.open));
  toggle.setAttribute("aria-label", toggle.title);
  toggle.append(icon("chevron"));
  toggle.addEventListener("click", () => h.toggle(m.id));
  const label = button("label", m.id);
  label.dataset.id = m.id;
  label.dataset.latest = String(m.latest); // for tests and tools: an open folder does not show it
  const folder = icon("folder");
  folder.classList.add("kind");
  label.append(folder, span("name", m.id));
  // a closed folder says what its newest version is and how it stands; an open one has its versions below, each with its own
  if (!m.open) label.append(span("detail", `v${m.latest}`), stateMark(m.state));
  label.addEventListener("click", () => h.toggle(m.id)); // a folder only opens and closes
  row.append(
    toggle,
    label,
    bin(`Delete the model ${m.id} with all its versions`, () => h.remove(m.id, null)),
  );
  li.append(row);
  if (m.open) {
    const children = document.createElement("ul");
    children.setAttribute("role", "group");
    if (!m.versions)
      children.append(Object.assign(document.createElement("li"), { className: "wait", textContent: "Loading…" }));
    for (const v of [...(m.versions ?? [])].sort((a, b) => b.version - a.version)) {
      children.append(version(m, v, h));
    }
    li.append(children);
  }
  return li;
}

function version(m: ModelRow, v: VersionRow, h: ModelListHandlers): HTMLElement {
  const child = document.createElement("li");
  child.setAttribute("role", "treeitem");
  if (v.selected) child.setAttribute("aria-selected", "true");
  const r = document.createElement("div");
  r.className = `row${v.selected ? " current" : ""}`;
  const spacer = span("spacer", "");
  const name = fileName(m.id, v.version);
  const b = button("label", name);
  b.dataset.id = m.id;
  b.dataset.version = String(v.version);
  const file = icon("file");
  file.classList.add("kind");
  b.append(file, span("name", name), stateMark(v.state));
  b.addEventListener("click", () => !v.selected && h.open(m.id, v.version === m.latest ? null : v.version));
  r.append(
    spacer,
    b,
    bin(`Delete ${name}`, () => h.remove(m.id, v.version)),
  );
  child.append(r);
  return child;
}

/** Up and Down move between the rows, Right opens a folder, Left closes it or goes from a file to its folder, Delete asks to delete. */
export function listKey(
  tree: HTMLElement,
  event: KeyboardEvent,
  h: ModelListHandlers,
  isOpen: (id: string) => boolean,
) {
  const rows = [...tree.querySelectorAll<HTMLButtonElement>("button.label")];
  const at = rows.indexOf(document.activeElement as HTMLButtonElement);
  if (at < 0) return;
  const id = rows[at].dataset.id ?? "";
  const folder = rows[at].dataset.version === undefined;
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    rows[(at + (event.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length]?.focus();
  } else if (event.key === "Delete") {
    event.preventDefault();
    h.remove(id, folder ? null : Number(rows[at].dataset.version));
  } else if (event.key === "ArrowRight" && folder && !isOpen(id)) {
    event.preventDefault();
    h.toggle(id);
  } else if (event.key === "ArrowLeft") {
    event.preventDefault();
    if (folder && isOpen(id)) h.toggle(id);
    else if (!folder) {
      const own = rows.find((r) => r.dataset.id === id && r.dataset.version === undefined);
      own?.focus();
    }
  }
}
