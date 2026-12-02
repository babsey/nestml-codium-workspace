// The blocks of a NESTML model and what is in the ones the workflow diagram draws: the equations (kernels, inlines
// and ODEs) and the steps of the update block. Pure text scanning, like declarations.ts: it only reports what is written.

export interface SourceLine {
  n: number; // 0-based line in the text
  indent: number;
  text: string; // trimmed, without the comment
}

export interface Block {
  name: string; // parameters, state, internals, equations, input, output, update, onReceive, onCondition
  args: string; // `exc_spikes` of `onReceive(exc_spikes):`
  line: number; // of the header
  body: SourceLine[];
}

const HEADER = /^(\s*)([A-Za-z_]\w*)\s*(?:\((.*)\))?\s*:\s*(?:#.*)?$/; // the condition of onCondition may hold parentheses
const BLOCKS = new Set([
  "parameters",
  "state",
  "internals",
  "equations",
  "input",
  "output",
  "update",
  "onReceive",
  "onCondition",
]);

const indentOf = (line: string): number => line.length - line.trimStart().length;

export function blocksOf(text: string): Block[] {
  const blocks: Block[] = [];
  let open: { block: Block; indent: number } | null = null;
  let inDocstring = false;
  text.split("\n").forEach((line, n) => {
    if ((line.match(/"""/g) ?? []).length % 2 === 1) inDocstring = !inDocstring;
    if (inDocstring || line.includes('"""')) return;
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return;
    const indent = indentOf(line);
    if (open && indent <= open.indent) open = null; // the block ended
    if (!open) {
      const header = HEADER.exec(line);
      if (header && BLOCKS.has(header[2])) {
        const block: Block = { name: header[2], args: (header[3] ?? "").trim(), line: n, body: [] };
        blocks.push(block);
        open = { block, indent };
      }
      return;
    }
    open.block.body.push({ n, indent, text: trimmed.replace(/\s+#.*$/, "") });
  });
  return blocks;
}

export interface Equation {
  kind: "kernel" | "inline" | "ode";
  name: string; // `V_m'` for an ODE
  expr: string;
  line: number;
}

const KERNEL = /^kernel\s+([A-Za-z_]\w*'*(?:\s*,\s*[A-Za-z_]\w*'*)*)\s*=\s*(.+)$/;
const INLINE = /^(?:recordable\s+)?inline\s+([A-Za-z_]\w*)\s+[^=]+?=\s*(.+)$/;
const ODE = /^([A-Za-z_]\w*'+)\s*=\s*(.+)$/;

/** The kernels, inline expressions and ODEs of the `equations` blocks, in the order of the text. */
export function equationsOf(blocks: readonly Block[]): Equation[] {
  const out: Equation[] = [];
  for (const block of blocks.filter((b) => b.name === "equations")) {
    for (const l of block.body) {
      const kernel = KERNEL.exec(l.text);
      if (kernel) {
        for (const name of kernel[1].split(","))
          out.push({ kind: "kernel", name: name.trim(), expr: kernel[2], line: l.n });
        continue;
      }
      const inline = INLINE.exec(l.text);
      if (inline) {
        out.push({ kind: "inline", name: inline[1], expr: inline[2], line: l.n });
        continue;
      }
      const ode = ODE.exec(l.text);
      if (ode) out.push({ kind: "ode", name: ode[1], expr: ode[2], line: l.n });
    }
  }
  return out;
}

export interface Step {
  title: string; // the header (`if V_m >= V_th`) or the first statement
  desc: string[]; // what is nested under it, or the statements that follow
  text: string; // everything the step says, for finding the names it uses
  line: number;
}

const MAX_DESC = 3;

/** The steps of an `update` block: each top-level `if`/`else`/loop, `integrate_odes()` alone, other statements grouped. */
export function stepsOf(body: readonly SourceLine[]): Step[] {
  if (!body.length) return [];
  const base = Math.min(...body.map((l) => l.indent));
  const steps: Step[] = [];
  let group: Step | null = null; // consecutive plain statements share a step
  const shorten = (lines: string[]): string[] => (lines.length > MAX_DESC ? [...lines.slice(0, MAX_DESC), "…"] : lines);
  for (let i = 0; i < body.length; i++) {
    const l = body[i];
    if (l.indent !== base) continue; // nested lines are taken with their header
    const nested: string[] = [];
    while (i + 1 < body.length && body[i + 1].indent > base) nested.push(body[++i].text);
    if (l.text.endsWith(":")) {
      group = null;
      steps.push({
        title: l.text.slice(0, -1).trim(),
        desc: shorten(nested),
        text: [l.text, ...nested].join("\n"),
        line: l.n,
      });
    } else if (/^integrate_odes\s*\(/.test(l.text)) {
      group = null;
      steps.push({ title: l.text, desc: [], text: l.text, line: l.n });
    } else if (group) {
      group.desc = shorten([...group.desc.filter((d) => d !== "…"), l.text]);
      group.text += `\n${l.text}`;
    } else {
      group = { title: l.text, desc: [], text: l.text, line: l.n };
      steps.push(group);
    }
  }
  return steps;
}

/** The names a piece of text uses (numbers like `1e3` do not count). */
export function identifiers(text: string): Set<string> {
  return new Set(text.match(/\b[A-Za-z_]\w*/g) ?? []);
}
