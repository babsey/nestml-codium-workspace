/**
 * What the model itself says about a variable: its declaration in a `state`, `parameters` or `internals` block,
 * for the hover tooltip where the name is used in another block (equations, update, ...). Pure text scanning:
 * it never evaluates anything and only reports what is written (type, value, comment).
 */

const VARIABLE_BLOCKS = new Set(["state", "parameters", "internals"]);
const HEADER = /^(\s*)([A-Za-z_]\w*)\s*:\s*(?:#.*)?$/;
const DECLARATION =
  /^\s*([A-Za-z_$][\w$]*(?:\[[^\]]*\])?(?:\s*,\s*[A-Za-z_$][\w$]*(?:\[[^\]]*\])?)*)\s+([^=#@]+?)\s*(?:=\s*([^#@]*?))?\s*(?:@[^#]*?)?\s*(?:#\s?(.*))?$/;

export interface Declaration {
  block: string;
  name: string;
  type: string;
  value: string | null;
  comment: string | null;
  line: number; // 0-based
}

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

/** Every variable declared in a state, parameters or internals block, in the order of the text. */
export function declarations(text: string): Declaration[] {
  const out: Declaration[] = [];
  const lines = text.split("\n");
  let block: string | null = null;
  let blockIndent = 0;
  let above: string[] = []; // comment lines directly above the next declaration
  let inDocstring = false;
  lines.forEach((line, i) => {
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
      if (block === null && VARIABLE_BLOCKS.has(header[2])) {
        block = header[2];
        blockIndent = header[1].length;
      }
      above = [];
      return;
    }
    const m = block === null ? null : DECLARATION.exec(line);
    if (m && block !== null) {
      const comment = m[4]?.trim() || above.join(" ").trim() || null;
      for (const raw of m[1].split(",")) {
        const name = raw.trim().replace(/\[.*$/, "");
        out.push({ block, name, type: m[2].trim(), value: m[3]?.trim() || null, comment, line: i });
      }
    }
    above = [];
  });
  return out;
}

/** The tooltip text for `name`, or null when no block of the model declares it. */
export function describeVariable(text: string, name: string): string | null {
  const d = declarations(text).find((x) => x.name === name);
  if (!d) return null;
  const head = `${d.block}: ${d.name} ${d.type}${d.value ? ` = ${d.value}` : ""}`;
  return d.comment ? `${head}\n${d.comment}` : head;
}

export interface VariableCompletion {
  label: string;
  type: "variable";
  detail: string;
  boost: number;
}

/** What the model's own variables offer for a typed prefix: first declaration of a name, in the order of the text. */
export function variableCompletions(text: string, prefix: string): VariableCompletion[] {
  const wanted = prefix.toLowerCase();
  const seen = new Set<string>();
  const out: VariableCompletion[] = [];
  for (const d of declarations(text)) {
    if (seen.has(d.name) || !d.name.toLowerCase().startsWith(wanted)) continue;
    seen.add(d.name);
    const detail = `${d.block}: ${d.type}${d.value ? ` = ${d.value}` : ""}`;
    out.push({ label: d.name, type: "variable", detail, boost: 99 }); // above the language's own words
  }
  return out;
}
