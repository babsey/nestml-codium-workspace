import { autocompletion, CompletionContext } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { HighlightStyle, syntaxHighlighting, indentUnit } from "@codemirror/language";
import { Diagnostic, linter, lintGutter, forceLinting, nextDiagnostic, previousDiagnostic } from "@codemirror/lint";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, hoverTooltip, keymap, lineNumbers, highlightActiveLine } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { ApiError, Backend, Finding, HttpBackend } from "./api";
import { allows, categoryOf, contextAt, serverTypes, unitCanStandAt } from "./completion-context";
import { describeVariable, variableCompletions } from "./declarations";
import { wordRange } from "./findings-model";
import { FindingsPanel } from "./findings-panel";
import { GenerationDialog } from "./generation";
import { createNestml, FALLBACK, nestml, parseVocabulary, Vocabulary } from "./nestml-language";

const highlight = HighlightStyle.define([
  { tag: t.keyword, color: "var(--tok-keyword)", fontWeight: "600" },
  { tag: t.typeName, color: "var(--tok-type)" },
  { tag: t.unit, color: "var(--tok-unit)" },
  { tag: [t.number, t.atom], color: "var(--tok-number)" },
  { tag: t.string, color: "var(--tok-string)" },
  { tag: t.comment, color: "var(--tok-comment)", fontStyle: "italic" },
  { tag: t.meta, color: "var(--tok-meta)" },
  { tag: t.special(t.variableName), color: "var(--tok-derivative)" },
  { tag: t.operator, color: "var(--tok-operator)" },
]);

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const params = new URLSearchParams(location.search);
const token = params.get("t") ?? sessionStorageGet("nestml-token") ?? "";
sessionStoragePut("nestml-token", token);
const backend: Backend = new HttpBackend(token);

function sessionStorageGet(k: string): string | null {
  try {
    return sessionStorage.getItem(k);
  } catch {
    return null;
  }
}
function sessionStoragePut(k: string, v: string) {
  try {
    sessionStorage.setItem(k, v);
  } catch {
    /* private mode */
  }
}

let current: { id: string; version: number } | null = null;

/** The span of a finding in the document: the whole identifier at its column (at least one character). */
function findingSpan(doc: EditorState["doc"], f: Finding): { from: number; to: number } {
  const line = doc.line(Math.min(Math.max(f.line ?? 1, 1), doc.lines));
  const [a, b] = wordRange(line.text, f.column ?? 0);
  const from = line.from + a;
  return { from, to: Math.min(Math.max(line.from + b, from + 1), doc.length) };
}

function toDiagnostics(view: EditorView, items: Finding[]): Diagnostic[] {
  return items.map((f) => ({ ...findingSpan(view.state.doc, f), severity: f.severity, message: f.message }));
}

function jumpTo(f: Finding) {
  const { from, to } = findingSpan(view.state.doc, f);
  view.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true });
  view.focus();
}

const panel = new FindingsPanel(
  {
    state: $("findings-state"),
    summary: $("findings-summary"),
    filters: $("findings-filters"),
    list: $("findings"),
    pill: $<HTMLButtonElement>("findings-pill"),
  },
  jumpTo,
);

const generation = new GenerationDialog(
  {
    dialog: $<HTMLDialogElement>("generation-dialog"),
    headline: $("generation-headline"),
    explanation: $("generation-explanation"),
    list: $("generation-findings"),
    close: $<HTMLButtonElement>("generation-close"),
    trigger: $<HTMLButtonElement>("generation"),
    pill: $<HTMLButtonElement>("generation-pill"),
  },
  jumpTo,
  (message) => status(message),
);

async function runGeneration() {
  if (generation.isRunning) return;
  const code = view.state.doc.toString();
  generation.start();
  try {
    generation.show(await backend.generation(code), view.state.doc.toString() !== code);
  } catch (e) {
    generation.fail((e as Error).message);
  }
}

const checker = linter(
  async (view) => {
    const code = view.state.doc.toString();
    panel.setChecking();
    let items: Finding[];
    try {
      items = await backend.check(code);
    } catch (e) {
      panel.setFailed((e as Error).message);
      return [];
    }
    if (view.state.doc.toString() === code) panel.setFindings(items); // otherwise a newer check is already due
    return toDiagnostics(view, items);
  },
  { delay: 600 },
);

let vocabulary: Vocabulary = FALLBACK; // the server's (from the language spec) once it has arrived

async function complete(ctx: CompletionContext) {
  const word = ctx.matchBefore(/[A-Za-z_$][\w$]*/);
  if (!word || (word.from === word.to && !ctx.explicit)) return null;
  const text = ctx.state.doc.toString();
  const context = contextAt(text, ctx.pos, vocabulary); // what can come here: a unit, a statement, a type...
  const anything = ctx.explicit && context.name === "none"; // Ctrl+Space asks for everything where nothing fits
  if (context.name === "none" && !anything) return null;
  const own =
    anything || context.categories.has("local")
      ? variableCompletions(text, word.text, anything ? undefined : (context.kinds ?? undefined))
      : [];
  const taken = new Set(own.map((v) => v.label));
  const types = anything ? undefined : serverTypes(context); // only the kinds that fit, before the server's cap
  const items = types && types.length === 0 ? [] : await backend.completions(word.text, types);
  const language = items.filter(
    (i) => !taken.has(i.label) && (anything || allows(context, categoryOf(i.label, i.type, vocabulary), i.label)),
  );
  return {
    from: word.from,
    options: [...own, ...language.map((i) => ({ label: i.label, type: i.type, detail: i.detail }))],
  };
}

const hover = hoverTooltip(async (view, pos) => {
  const w = view.state.wordAt(pos);
  if (!w) return null;
  const word = view.state.sliceDoc(w.from, w.to);
  const text = view.state.doc.toString();
  const own = describeVariable(text, word); // the model's own name first
  // `C = 2` is a variable, not coulomb: a unit's name says nothing where no unit can stand
  if (!own && vocabulary.units.includes(word) && !unitCanStandAt(text, w.from, vocabulary)) return null;
  const doc = own ?? (await backend.hover(word));
  if (!doc) return null;
  return {
    pos: w.from,
    end: w.to,
    create: () => {
      const dom = document.createElement("div");
      dom.className = "tip";
      dom.textContent = doc;
      return { dom };
    },
  };
});

const language = new Compartment(); // the highlighter's language: swapped when the server's vocabulary arrives

const view = new EditorView({
  parent: $("editor"),
  state: EditorState.create({
    doc: "model my_neuron:\n    state:\n        V_m mV = -70 mV\n\n    update:\n        V_m += 1 mV\n",
    extensions: [
      lineNumbers(),
      highlightActiveLine(),
      history(),
      language.of(nestml),
      syntaxHighlighting(highlight),
      indentUnit.of("    "),
      keymap.of([
        ...defaultKeymap,
        ...historyKeymap,
        indentWithTab,
        {
          key: "Mod-s",
          run: () => {
            void save();
            return true;
          },
        },
        { key: "F8", run: nextDiagnostic },
        { key: "Shift-F8", run: previousDiagnostic },
      ]),
      autocompletion({ override: [complete] }),
      hover,
      checker,
      lintGutter(),
      EditorView.updateListener.of((u) => {
        if (u.docChanged) generation.forget();
        if (u.selectionSet || u.docChanged) {
          void backend
            .reportState({ ...current, cursor_line: u.state.doc.lineAt(u.state.selection.main.head).number })
            .catch(() => {});
        }
      }),
    ],
  }),
});

let baseline = view.state.doc.toString(); // text as last loaded or saved; differs => unsaved changes

const isDirty = () => view.state.doc.toString() !== baseline;

function status(msg: string) {
  $("status").textContent = msg;
}

async function refreshModels() {
  const ul = $("models");
  ul.replaceChildren();
  for (const m of await backend.models()) {
    const li = document.createElement("li");
    li.textContent = `${m.id} (v${m.latest})`;
    li.onclick = () => void open(m.id);
    ul.append(li);
  }
}

async function open(id: string, version?: number) {
  const doc = await backend.model(id, version);
  current = { id: doc.id, version: doc.version };
  baseline = doc.code;
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: doc.code } });
  $<HTMLInputElement>("model-id").value = doc.id;
  status(`${doc.id} v${doc.version}`);
  forceLinting(view);
}

async function save() {
  const id = $<HTMLInputElement>("model-id").value.trim();
  try {
    const base = current && current.id === id ? current.version : undefined;
    const saved = await backend.save(id, view.state.doc.toString(), base);
    current = saved;
    baseline = view.state.doc.toString();
    status(`saved ${saved.id} v${saved.version}`);
    await refreshModels();
  } catch (e) {
    status(
      e instanceof ApiError && e.kind === "conflict"
        ? `conflict: ${e.message}`
        : `save failed: ${(e as Error).message}`,
    );
  }
}

const dialog = $<HTMLDialogElement>("open-dialog");
const modelSelect = $<HTMLSelectElement>("open-model");
const versionSelect = $<HTMLSelectElement>("open-version");

function option(value: string, text: string): HTMLOptionElement {
  const o = document.createElement("option");
  o.value = value;
  o.textContent = text; // textContent: model ids are user data
  return o;
}

async function fillVersions() {
  versionSelect.replaceChildren();
  if (!modelSelect.value) return;
  const versions = await backend.history(modelSelect.value);
  for (const v of [...versions].reverse())
    versionSelect.append(option(String(v.version), `v${v.version}${v.validated ? " ✓" : ""}`));
}

async function showOpenDialog() {
  const models = await backend.models();
  if (!models.length) {
    status("no saved models yet");
    return;
  }
  modelSelect.replaceChildren(...models.map((m) => option(m.id, m.id)));
  if (current && models.some((m) => m.id === current!.id)) modelSelect.value = current.id;
  await fillVersions();
  dialog.showModal();
}

function openSelected() {
  const id = modelSelect.value,
    version = Number(versionSelect.value);
  dialog.close();
  if (isDirty() && !confirm("Discard unsaved changes?")) return;
  open(id, version).catch((e: Error) => status(`open failed: ${e.message}`));
}

modelSelect.onchange = () => void fillVersions().catch((e: Error) => status(`open failed: ${e.message}`));
$("open").onclick = () => void showOpenDialog().catch((e: Error) => status(`open failed: ${e.message}`));
$("open-confirm").onclick = openSelected;
$("open-cancel").onclick = () => dialog.close();
const libraryDialog = $<HTMLDialogElement>("library-dialog");
const librarySelect = $<HTMLSelectElement>("library-model");

async function showLibraryDialog() {
  const items = await backend.library();
  if (!items.length) {
    status("library is empty: run `nestml-fetch-models` to download the NESTML models");
    return;
  }
  librarySelect.replaceChildren();
  for (const kind of [...new Set(items.map((i) => i.kind))]) {
    const group = document.createElement("optgroup");
    group.label = kind;
    for (const i of items.filter((x) => x.kind === kind)) group.append(option(`${kind}/${i.name}`, i.name));
    librarySelect.append(group);
  }
  libraryDialog.showModal();
}

async function loadFromLibrary() {
  const [kind, name] = librarySelect.value.split("/");
  libraryDialog.close();
  if (isDirty() && !confirm("Discard unsaved changes?")) return;
  const model = await backend.libraryModel(kind, name);
  current = null; // not a workspace model yet: Save creates a version without a base to conflict with
  baseline = ""; // never saved, so leaving it later asks before discarding
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: model.code } });
  $<HTMLInputElement>("model-id").value = model.name;
  status(`loaded ${kind}/${name} from the library (not saved yet)`);
  forceLinting(view);
}

$("library").onclick = () => void showLibraryDialog().catch((e: Error) => status(`library failed: ${e.message}`));
$("library-confirm").onclick = () => void loadFromLibrary().catch((e: Error) => status(`library failed: ${e.message}`));
$("library-cancel").onclick = () => libraryDialog.close();
$("save").onclick = () => void save();
$("generation").onclick = () => void runGeneration();
void refreshModels().then(() => {
  const id = params.get("model");
  if (id) {
    const v = params.get("version");
    return open(id, v ? Number(v) : undefined);
  }
});

// A NESTML that is missing or too old is worth saying once, where the user will see it.
backend
  .environment()
  .then((nestml) => {
    const text = nestml.ready ? nestml.warning : `Checks cannot run: ${nestml.problem ?? "NESTML is not usable"}`;
    if (!text) return;
    const banner = $("environment-banner");
    banner.textContent = text;
    banner.hidden = false;
  })
  .catch(() => {}); // the banner is a courtesy: the editor works without it

// The highlighter reads the language spec through the server; without it the built-in word lists stay.
void backend
  .vocabulary()
  .then((raw) => {
    const parsed = parseVocabulary(raw);
    if (!parsed) return;
    vocabulary = parsed;
    view.dispatch({ effects: language.reconfigure(createNestml(parsed)) });
  })
  .catch(() => undefined);
