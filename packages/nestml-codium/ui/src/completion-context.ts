/**
 * What can come next at the cursor, so that completion offers units after a number but not in a statement, block
 * names only where a block can start, input ports inside `onReceive(`, and nothing where a new name is being typed.
 *
 * Pure text reading, like `declarations.ts`: the line before the cursor and the block it sits in (found by
 * indentation). It is a heuristic and says so: where it cannot tell, it offers what an expression may contain, the
 * widest useful set. It never evaluates anything.
 */
import type { Kind } from "./declarations";
import type { Vocabulary } from "./nestml-language";

/** What an item is, for deciding whether it fits: a language word by its role, a name of the model as `local`. */
export type Category = "block" | "signal" | "keyword" | "atom" | "type" | "unit" | "function" | "variable" | "local";

export interface Context {
  name: "none" | "block" | "type" | "unit" | "signal" | "port" | "expression";
  categories: ReadonlySet<Category>;
  words: ReadonlySet<string>; // single words allowed on top of the categories (`step` after a number)
  kinds: ReadonlySet<Kind> | null; // which names of the model fit (null: all)
}

// Grammar roles the spec does not tell: which keywords end a declaration's value or start a statement.
const SIGNAL_WORDS = new Set(["spike", "continuous", "inhibitory", "excitatory"]);
const AFTER_NUMBER_WORDS = ["and", "or", "step", "if", "else"];
const VARIABLE_BLOCKS = new Set(["state", "parameters", "internals"]);

const NAME = String.raw`[A-Za-z_$][\w$]*`;
const DECLARED = String.raw`${NAME}(?:\[[^\]]*\])?`;
const HEADER = /^\s*([A-Za-z_]\w*)\b[^#\n]*:\s*(?:#.*)?$/;
const AFTER_NAMES = new RegExp(String.raw`^\s*${DECLARED}(?:\s*,\s*${DECLARED})*\s+$`); // `V_m ` or `a, b `: a type
const INLINE_AFTER_NAME = new RegExp(String.raw`^\s*(?:recordable\s+)?inline\s+${NAME}\s+$`);
const NAME_BEING_DECLARED = /^\s*(?:recordable\s+)?(?:inline|kernel)\s+$/;
const KERNEL_AFTER_NAME = new RegExp(String.raw`^\s*kernel\s+${NAME}'*(?:\s*,\s*${NAME}'*)*\s+$`);
const HANDLER_ARGUMENT = /(?:^|\s)(onReceive|onCondition)\s*\(\s*$/;
const FUNCTION_SIGNATURE = /^\s*function\b[^:]*$/;
const NUMBER = String.raw`(?<![\w$.])(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?`;
const AFTER_NUMBER = new RegExp(String.raw`${NUMBER}\s*$`);
const AFTER_OPERATOR = /([\w$.]+)\s*(?:\*\*|[/*])\s*$/;

const set = <T>(...xs: T[]): ReadonlySet<T> => new Set(xs);
const NOTHING: Context = { name: "none", categories: set(), words: set(), kinds: null };
const EXPRESSION: Context = {
  name: "expression",
  categories: set<Category>("keyword", "atom", "function", "variable", "local"),
  words: set(),
  kinds: null,
};

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

/** Inside a comment or a string (the part of the line before the cursor, and `"""` docstrings above it)? */
function inCommentOrString(textBefore: string, lineBefore: string): boolean {
  if ((textBefore.match(/"""/g) ?? []).length % 2 === 1) return true;
  let quoted = false;
  for (let i = 0; i < lineBefore.length; i++) {
    const ch = lineBefore[i];
    if (quoted) {
      if (ch === "\\") i++;
      else if (ch === '"') quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === "#") return true;
  }
  return quoted;
}

/** The block the line is in (`state`, `update`, `model`...), found by climbing the less indented headers; null at top. */
function enclosingBlock(textBefore: string, lineStart: number, indent: number, structural: Set<string>): string | null {
  const lines = textBefore.slice(0, lineStart).split("\n");
  let need = indent;
  for (let i = lines.length - 1; i >= 0 && need > 0; i--) {
    const line = lines[i];
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const here = indentOf(line);
    if (here >= need) continue;
    const header = HEADER.exec(line);
    if (header && structural.has(header[1])) return header[1];
    need = here; // an `if`, `for`... header: its own parent is what we want
  }
  return null;
}

/** After a number a unit (or a word that continues the expression) can follow; after `*` or `/` a unit as well. */
function expressionContext(head: string, units: Set<string>): Context {
  if (AFTER_NUMBER.test(head)) {
    return { ...NOTHING, name: "unit", categories: set<Category>("unit"), words: new Set(AFTER_NUMBER_WORDS) };
  }
  const operator = AFTER_OPERATOR.exec(head);
  if (operator && (units.has(operator[1]) || new RegExp(`^${NUMBER}$`).test(operator[1]))) {
    return { ...EXPRESSION, categories: new Set<Category>([...EXPRESSION.categories, "unit"]) };
  }
  return EXPRESSION;
}

const typeContext: Context = { ...NOTHING, name: "type", categories: set<Category>("type", "unit") };
const signalContext: Context = { ...NOTHING, name: "signal", categories: set<Category>("signal") };

/** What can come at `pos` in `text`, given the language's words (`vocabulary`). */
export function contextAt(text: string, pos: number, vocabulary: Vocabulary): Context {
  const textBefore = text.slice(0, pos);
  const lineStart = textBefore.lastIndexOf("\n") + 1;
  const before = textBefore.slice(lineStart);
  if (inCommentOrString(textBefore, before)) return NOTHING;
  const head = before.replace(/[\w$]*$/, ""); // the line before the word being typed
  const units = new Set(vocabulary.units);
  const structural = new Set([...vocabulary.blocks, "function"]);
  const block = enclosingBlock(textBefore, lineStart, indentOf(before), structural);

  const handler = HANDLER_ARGUMENT.exec(head);
  if (handler) {
    return handler[1] === "onReceive"
      ? { ...NOTHING, name: "port", categories: set<Category>("local"), kinds: set<Kind>("input") }
      : EXPRESSION;
  }
  if (head.trim() === "") {
    // the start of a line: a block where blocks go, a statement inside them, a new name in a declaration
    if (block === null || block === "model") return { ...NOTHING, name: "block", categories: set<Category>("block") };
    if (VARIABLE_BLOCKS.has(block) || block === "input") return NOTHING;
    if (block === "output") return signalContext;
    return EXPRESSION;
  }
  if (VARIABLE_BLOCKS.has(block ?? "")) {
    if (AFTER_NAMES.test(head)) return typeContext;
    return head.includes("=") ? expressionContext(head, units) : NOTHING;
  }
  if (block === "input") {
    if (head.includes("<-")) return signalContext;
    return AFTER_NAMES.test(head) ? typeContext : NOTHING;
  }
  if (block === "output") return NOTHING;
  if (block === "equations") {
    if (INLINE_AFTER_NAME.test(head)) return typeContext;
    if (NAME_BEING_DECLARED.test(head) || KERNEL_AFTER_NAME.test(head)) return NOTHING;
  }
  if (FUNCTION_SIGNATURE.test(head)) return NOTHING;
  return block === null || block === "model" ? NOTHING : expressionContext(head, units);
}

/** The category of an item the server returned (`type` is its kind there: keyword, type, function, variable, unit). */
export function categoryOf(label: string, type: string, vocabulary: Vocabulary): Category {
  if (type === "keyword") {
    if (vocabulary.blocks.includes(label)) return "block";
    if (SIGNAL_WORDS.has(label)) return "signal";
    return vocabulary.atoms.includes(label) ? "atom" : "keyword";
  }
  return type === "type" || type === "unit" || type === "function" || type === "variable" ? type : "keyword";
}

export function allows(context: Context, category: Category, label: string): boolean {
  return context.categories.has(category) || context.words.has(label);
}

/** The kinds of item to ask the server for (the language's words come as `keyword`); empty: no need to ask. */
export function serverTypes(context: Context): string[] {
  const wanted = new Set<string>();
  for (const c of context.categories) {
    if (c === "block" || c === "signal" || c === "atom" || c === "keyword") wanted.add("keyword");
    else if (c !== "local") wanted.add(c);
  }
  if (context.words.size > 0) wanted.add("keyword");
  return [...wanted];
}

/** Can a unit stand at `pos` (after a number, as a declaration's type, after `*` or `/`)? Then a unit name there is a unit. */
export function unitCanStandAt(text: string, pos: number, vocabulary: Vocabulary): boolean {
  return contextAt(text, pos, vocabulary).categories.has("unit");
}
