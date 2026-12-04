import { autocompletion, CompletionContext } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { syntaxHighlighting, indentUnit } from "@codemirror/language";
import { Diagnostic, linter, lintGutter, nextDiagnostic, previousDiagnostic } from "@codemirror/lint";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, hoverTooltip, keymap, lineNumbers, highlightActiveLine } from "@codemirror/view";
import { Backend, Finding, HttpBackend } from "./api";
import { allows, categoryOf, contextAt, serverTypes, unitCanStandAt } from "./completion-context";
import { describeVariable, variableCompletions } from "./declarations";
import { wordRange } from "./findings-model";
import { FindingsPanel } from "./findings-panel";
import { GenerationDialog } from "./generation";
import { createNestml, FALLBACK, nestml, parseVocabulary, Vocabulary } from "./nestml-language";
import { CompareView } from "./compare";
import { Dialogs } from "./dialogs";
import { Documents, TEMPLATE } from "./documents";
import { headerFold } from "./header-fold";
import { PythonPanel } from "./python-panel";
import { SetupDialog } from "./setup-dialog";
import { highlight } from "./highlight-style";
import { PathNavigation } from "./navigation";
import { applyIcons } from "./icons";
import { CharacterisationPanel } from "./characterisation-panel";
import { DiagramView } from "./diagram-view";
import { Dock } from "./dock";
import { ActivityBar, Resizer } from "./layout";
import { LibraryPanel } from "./library-panel";
import { parameterRows, stateRows } from "./parameters-model";
import { ParametersPanel } from "./parameters-panel";
import { SideTabs } from "./side-tabs";
import { VersionBar } from "./version-bar";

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
    summary: $("findings-summary"),
    list: $("findings"),
    pill: $<HTMLButtonElement>("findings-pill"),
  },
  jumpTo,
  (line) => (line >= 1 && line <= view.state.doc.lines ? view.state.doc.line(line).text : undefined),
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
const readOnly = new Compartment(); // an old version is shown read-only
const compare = new CompareView();

const view = new EditorView({
  parent: $("editor-body"),
  state: EditorState.create({
    doc: TEMPLATE,
    extensions: [
      lineNumbers(),
      headerFold,
      highlightActiveLine(),
      history(),
      language.of(nestml),
      readOnly.of([]),
      compare.extension,
      syntaxHighlighting(highlight),
      indentUnit.of("    "),
      keymap.of([
        ...defaultKeymap,
        ...historyKeymap,
        indentWithTab,
        {
          key: "Mod-s",
          run: () => {
            void docs.save();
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
        if (u.docChanged) parameters?.refresh();
        if (u.docChanged) versionBar?.syncHistory();
        if (u.docChanged) docs?.noteEdit();
        if (u.docChanged) {
          diagramSoon();
          characterisation.markStale();
          python.markStale();
        }
        if (u.selectionSet || u.docChanged) {
          void backend
            .reportState({ ...docs.current, cursor_line: u.state.doc.lineAt(u.state.selection.main.head).number })
            .catch(() => {});
        }
      }),
    ],
  }),
});

function status(msg: string, model = "") {
  const line = $("status");
  line.textContent = msg;
  line.dataset.model = model; // what the message is about (a model and version): for tests, not shown
}

/** The model's name and version: the title of the parameters and of the page. */
function modelTitle(): string {
  const name = $<HTMLInputElement>("model-id").value.trim() || "model";
  const open = docs.current;
  return open && open.id === name ? `${name} v${open.version}` : `${name} (not saved)`;
}

function showTitle(): void {
  document.title = `${modelTitle()} · NESTML Codium`;
}

const characterisation = new CharacterisationPanel($("characterisation"), {
  text: () => docs.text(),
  model: () => docs.current?.id ?? "",
  stream: (code, options, onEvent, signal, parts) =>
    backend.characterisationStream(code, options, onEvent, signal, parts),
  stored: (code, options, parts) => backend.characterisationStored(code, options, parts),
});
let modelLoaded = false; // the Python tab waits for the first model: the editor starts with a template
const python = new PythonPanel($("python"), {
  text: () => docs.text(),
  python: (code) => backend.python(code),
});
const docs: Documents = new Documents({
  backend,
  view,
  nav: new PathNavigation(window),
  status,
  modelId: $<HTMLInputElement>("model-id"),
  tabStrip: $("tabstrip"),
  modelList: $("models"),
  saveButton: $<HTMLButtonElement>("save"),
  newVersionButton: $<HTMLButtonElement>("new-version"),
  readOnly: () => versionBar.readOnly,
  after: async (): Promise<void> => {
    await versionBar.refresh();
    showTitle();
    if (sideTabs.shown === "characterisation") void characterisation.restore(); // the charts follow the model
    modelLoaded = true;
    if (sideTabs.shown === "python") python.show(); // so does the code
  },
});
const libraryLoad = (kind: string, name: string) =>
  docs.loadFromLibrary(kind, name).catch((e: Error) => status(`library failed: ${e.message}`));
new Dialogs(
  backend,
  status,
  () => docs.current?.id ?? null,
  (id, version) => docs.request(id, version),
  libraryLoad,
);
$("save").onclick = () => void docs.save();
$("new-version").onclick = () => void docs.save(true);
$("new").onclick = () => docs.newModel();

const versionBar: VersionBar = new VersionBar({
  backend,
  view,
  readOnly,
  compare,
  current: () => docs.current,
  savedText: () => docs.baseline,
  setCurrent: (c) => (docs.current = c),
  openVersion: (id, version) => docs.request(id, version),
  status,
  changed: () => {
    parameters.refresh();
    docs.syncButtons(); // an older version is read-only
  },
});
const libraryPanel = new LibraryPanel(backend, $("library-list"), $("library-note"), libraryLoad);
const main = $("main");
new ActivityBar(main, (panel) => {
  if (panel === "library") void libraryPanel.load();
});
new Resizer(main, $("nav-splitter"), $("left-panel"), "--nav-user", "nestml-codium-nav-width", "left");
const docked = () => main.classList.contains("dock-bottom");
new Dock(main);
const side = $("findings-panel");
new Resizer(main, $("splitter"), side, "--side-user", "nestml-codium-side-width", "right", () => !docked());
new Resizer(main, $("splitter"), side, "--side-user-h", "nestml-codium-side-height", "bottom", docked);
const parameters = new ParametersPanel(
  $("parameters"),
  {
    text: () => view.state.doc.toString(),
    readOnly: () => versionBar.readOnly,
    replaceLine: (n, text) => {
      const line = view.state.doc.line(n + 1);
      view.dispatch({ changes: { from: line.from, to: line.to, insert: text } });
    },
  },
  (text) => [
    { title: "Parameters", rows: parameterRows(text) },
    { title: "State", rows: stateRows(text) },
  ],
);
const diagram = new DiagramView($("diagram"), (line) => {
  const doc = view.state.doc;
  view.dispatch({
    selection: { anchor: doc.line(Math.min(Math.max(line + 1, 1), doc.lines)).from },
    scrollIntoView: true,
  });
  view.focus();
});
const sideTabs = new SideTabs(main, (tab) => {
  parameters.refresh();
  main.classList.toggle("diagram-open", tab === "diagram" || tab === "characterisation"); // both want room
  main.classList.toggle("python-open", tab === "python");
  if (tab === "python" && modelLoaded) python.show(); // (before the first model is loaded it is the template)
  if (tab === "characterisation") {
    characterisation.markStale();
    void characterisation.restore();
  }
  if (tab === "diagram") diagram.update(docs.text(), docs.current?.id ?? "");
});
let diagramTimer: ReturnType<typeof setTimeout> | undefined;
/** The text changed: the diagram follows a moment later, but only while it is the tab on the screen. */
function diagramSoon(): void {
  if (sideTabs.shown !== "diagram") return;
  clearTimeout(diagramTimer);
  diagramTimer = setTimeout(() => diagram.update(docs.text(), docs.current?.id ?? ""), 250);
}
$("model-id").addEventListener("input", () => {
  $("model-id").removeAttribute("aria-invalid");
  parameters.refresh(); // its title is the name
  showTitle();
  docs.syncButtons(); // a new name can be saved
});
applyIcons();
$("generation").onclick = () => void runGeneration();
void docs.start();

const setup = new SetupDialog(backend);
void setup.start(); // the settings button takes its colour from the report, and the dialog opens when NESTML cannot be used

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
