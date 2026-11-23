/**
 * What the model itself says about a name: its declaration, for the hover tooltip and the completion list where the
 * name is used in another block (equations, update, ...). Four kinds are read: variables of a `state`, `parameters`
 * or `internals` block, input ports of the `input` block, and kernels and inline expressions of the `equations`
 * block. Pure text scanning: it never evaluates anything and only reports what is written (type, value, comment).
 */

const VARIABLE_BLOCKS = new Set(["state", "parameters", "internals"]);
const BLOCKS = new Set([...VARIABLE_BLOCKS, "input", "equations"]);
const NAME = String.raw`[A-Za-z_$][\w$]*`;
const COMMENT = String.raw`(?:#\s?(.*))?$`;
const HEADER = /^(\s*)([A-Za-z_]\w*)\s*:\s*(?:#.*)?$/;
const VARIABLE = new RegExp(
  String.raw`^\s*(${NAME}(?:\[[^\]]*\])?(?:\s*,\s*${NAME}(?:\[[^\]]*\])?)*)\s+([^=#@]+?)\s*(?:=\s*([^#@]*?))?\s*(?:@[^#]*?)?\s*${COMMENT}`,
);
const INPUT = new RegExp(String.raw`^\s*(${NAME})(?:\[[^\]]*\])?\s*(?:([^<#]+?)\s*)?<-\s*([^#]*?)\s*${COMMENT}`);
const KERNEL = new RegExp(String.raw`^\s*kernel\s+(${NAME}'*(?:\s*,\s*${NAME}'*)*)\s*=\s*([^#]*?)\s*${COMMENT}`);
const INLINE = new RegExp(String.raw`^\s*(?:recordable\s+)?inline\s+(${NAME})\s+([^=#]+?)\s*=\s*([^#]*?)\s*${COMMENT}`);

export type Kind = "variable" | "input" | "kernel" | "inline";

export interface Declaration {
  block: string;
  kind: Kind;
  name: string;
  type: string; // "" for a kernel and for an input port that names no type
  value: string | null; // the expression after `=`; for an input port the signal (`spike`, `continuous`, ...)
  comment: string | null;
  line: number; // 0-based
}

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

type Parsed = Omit<Declaration, "block" | "line" | "comment"> & { comment: string | null };

function parseLine(block: string, line: string): Parsed[] {
  const make = (kind: Kind, name: string, type: string, value: string | null, comment?: string): Parsed => ({
    kind,
    name,
    type: type.trim(),
    value: value?.trim() || null,
    comment: comment?.trim() || null,
  });
  if (VARIABLE_BLOCKS.has(block)) {
    const m = VARIABLE.exec(line);
    if (!m) return [];
    return m[1].split(",").map((raw) => make("variable", raw.trim().replace(/\[.*$/, ""), m[2], m[3], m[4]));
  }
  if (block === "input") {
    const m = INPUT.exec(line);
    return m ? [make("input", m[1], m[2] ?? "", m[3], m[4])] : [];
  }
  const kernel = KERNEL.exec(line);
  if (kernel)
    return kernel[1].split(",").map((raw) => make("kernel", raw.trim().replace(/'+$/, ""), "", kernel[2], kernel[3]));
  const inline = INLINE.exec(line);
  return inline ? [make("inline", inline[1], inline[2], inline[3], inline[4])] : [];
}

/** Every name a model declares in the blocks above, in the order of the text. */
export function declarations(text: string): Declaration[] {
  const out: Declaration[] = [];
  let block: string | null = null;
  let blockIndent = 0;
  let above: string[] = []; // comment lines directly above the next declaration
  let inDocstring = false;
  text.split("\n").forEach((line, i) => {
    if ((line.match(/"""/g) ?? []).length % 2 === 1) inDocstring = !inDocstring;
    if (inDocstring || line.includes('"""')) return;
    const trimmed = line.trim();
    if (!trimmed) {
      above = [];
      return;
    }
    if (trimmed.startsWith("#")) {
      above.push(trimmed.replace(/^#+\s?/, ""));
      return;
    }
    if (block !== null && indentOf(line) <= blockIndent) block = null; // the block ended
    const header = HEADER.exec(line);
    if (header) {
      if (block === null && BLOCKS.has(header[2])) {
        block = header[2];
        blockIndent = header[1].length;
      }
      above = [];
      return;
    }
    if (block !== null) {
      for (const p of parseLine(block, line))
        out.push({ ...p, block, comment: p.comment ?? (above.join(" ").trim() || null), line: i });
    }
    above = [];
  });
  return out;
}

/** The label of a declaration's kind: the block of a variable, else `input`, `kernel` or `inline`. */
function label(d: Declaration): string {
  return d.kind === "variable" ? d.block : d.kind;
}

/** What follows the name: `ms = 10 ms`, `pA <- continuous`, `= delta(t)`, `pA = convolve(...)`. */
function rest(d: Declaration): string {
  if (d.kind === "input") return `${d.type ? `${d.type} ` : ""}<- ${d.value ?? ""}`.trim();
  if (d.kind === "kernel") return `= ${d.value ?? ""}`.trim();
  return `${d.type}${d.value ? ` = ${d.value}` : ""}`;
}

/** The tooltip text for `name`, or null when no block of the model declares it. */
export function describeVariable(text: string, name: string): string | null {
  const d = declarations(text).find((x) => x.name === name);
  if (!d) return null;
  const head = `${label(d)}: ${d.name} ${rest(d)}`.trimEnd();
  return d.comment ? `${head}\n${d.comment}` : head;
}

const COMPLETION_TYPE = { variable: "variable", input: "property", kernel: "function", inline: "variable" } as const;

export interface VariableCompletion {
  label: string;
  kind: Kind;
  type: (typeof COMPLETION_TYPE)[Kind];
  detail: string;
  boost: number;
}

/** What the model's own names offer for a typed prefix: the first declaration of a name, in the order of the text. */
export function variableCompletions(text: string, prefix: string, kinds?: ReadonlySet<Kind>): VariableCompletion[] {
  const wanted = prefix.toLowerCase();
  const seen = new Set<string>();
  const out: VariableCompletion[] = [];
  for (const d of declarations(text)) {
    if (seen.has(d.name) || !d.name.toLowerCase().startsWith(wanted) || (kinds && !kinds.has(d.kind))) continue;
    seen.add(d.name);
    out.push({
      label: d.name,
      kind: d.kind,
      type: COMPLETION_TYPE[d.kind],
      detail: `${label(d)}: ${rest(d)}`,
      boost: 99,
    }); // above the language's words
  }
  return out;
}
