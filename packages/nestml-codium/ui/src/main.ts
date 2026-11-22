import { autocompletion, CompletionContext } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { HighlightStyle, syntaxHighlighting, indentUnit } from "@codemirror/language";
import { Diagnostic, linter, lintGutter, forceLinting } from "@codemirror/lint";
import { EditorState } from "@codemirror/state";
import { EditorView, hoverTooltip, keymap, lineNumbers, highlightActiveLine } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { ApiError, Backend, Finding, HttpBackend } from "./api";
import { nestml } from "./nestml-language";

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

function sessionStorageGet(k: string): string | null { try { return sessionStorage.getItem(k); } catch { return null; } }
function sessionStoragePut(k: string, v: string) { try { sessionStorage.setItem(k, v); } catch { /* private mode */ } }

let current: { id: string; version: number } | null = null;
let findings: Finding[] = [];

function toDiagnostics(view: EditorView, items: Finding[]): Diagnostic[] {
  const doc = view.state.doc;
  return items.map((f) => {
    const line = doc.line(Math.min(Math.max(f.line ?? 1, 1), doc.lines));
    const from = Math.min(line.from + (f.column ?? 0), line.to);
    return { from, to: Math.max(from + 1, Math.min(line.to, from + 1)), severity: f.severity, message: f.message };
  });
}

const checker = linter(async (view) => {
  try {
    findings = await backend.check(view.state.doc.toString());
  } catch (e) {
    status(`check failed: ${(e as Error).message}`);
    return [];
  }
  renderFindings(view);
  return toDiagnostics(view, findings);
}, { delay: 600 });

async function complete(ctx: CompletionContext) {
  const word = ctx.matchBefore(/[A-Za-z_$][\w$]*/);
  if (!word || (word.from === word.to && !ctx.explicit)) return null;
  const items = await backend.completions(word.text);
  return { from: word.from, options: items.map((i) => ({ label: i.label, type: i.type, detail: i.detail })) };
}

const hover = hoverTooltip(async (view, pos) => {
  const w = view.state.wordAt(pos);
  if (!w) return null;
  const doc = await backend.hover(view.state.sliceDoc(w.from, w.to));
  if (!doc) return null;
  return { pos: w.from, end: w.to, create: () => { const dom = document.createElement("div"); dom.className = "tip"; dom.textContent = doc; return { dom }; } };
});

const view = new EditorView({
  parent: $("editor"),
  state: EditorState.create({
    doc: "model my_neuron:\n    state:\n        V_m mV = -70 mV\n\n    update:\n        V_m += 1 mV\n",
    extensions: [
      lineNumbers(), highlightActiveLine(), history(), nestml, syntaxHighlighting(highlight), indentUnit.of("    "),
      keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab, { key: "Mod-s", run: () => { void save(); return true; } }]),
      autocompletion({ override: [complete] }), hover, checker, lintGutter(),
      EditorView.updateListener.of((u) => {
        if (u.selectionSet || u.docChanged) {
          void backend.reportState({ ...current, cursor_line: u.state.doc.lineAt(u.state.selection.main.head).number }).catch(() => {});
        }
      }),
    ],
  }),
});

function status(msg: string) { $("status").textContent = msg; }

function renderFindings(v: EditorView) {
  const ul = $("findings");
  ul.replaceChildren();
  if (!findings.length) { const li = document.createElement("li"); li.className = "ok"; li.textContent = "No findings"; ul.append(li); return; }
  for (const f of findings) {
    const li = document.createElement("li");
    li.className = f.severity;
    li.textContent = `${f.line ?? "?"}:${f.column ?? "?"}  ${f.message}`;  // textContent: never HTML
    li.title = f.code;
    li.onclick = () => { if (f.line) { const l = v.state.doc.line(Math.min(f.line, v.state.doc.lines)); v.dispatch({ selection: { anchor: l.from }, scrollIntoView: true }); v.focus(); } };
    ul.append(li);
  }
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
    status(`saved ${saved.id} v${saved.version}`);
    await refreshModels();
  } catch (e) {
    status(e instanceof ApiError && e.kind === "conflict" ? `conflict: ${e.message}` : `save failed: ${(e as Error).message}`);
  }
}

$("save").onclick = () => void save();
void refreshModels().then(() => { const id = params.get("model"); if (id) { const v = params.get("version"); return open(id, v ? Number(v) : undefined); } });
