// The workflow of a model as a graph: which input ports feed which equations, which equations feed the update block,
// what its lines write back to the state and where a spike leaves. Built from the text alone (model-structure.ts and
// declarations.ts); it draws what is written, it never evaluates anything.
//
// The update block (and each onCondition/onReceive handler) is ONE node whose rows are its lines, nested by indentation.
// An arrow ends at the row it concerns (the ODEs at `integrate_odes()`, the spike at `emit_spike()`), so the ids of the
// rows are the ends of the edges; `owners` says which node a row is in.

import { declarations } from "./declarations";
import { Equation, SourceLine, blocksOf, equationsOf, identifiers } from "./model-structure";

export type NodeKind = "input" | "output" | "kernel" | "eq" | "block" | "params" | "state";

/** One line of a block: a statement, the header of an if/else (a condition), or emit_spike(). */
export interface DRow {
  id: string;
  text: string;
  depth: number; // how deep it is nested: 0 for a line of the block itself
  kind: "stmt" | "cond" | "emit";
  line: number | null; // 0-based; where a click goes in the text
}

export interface DNode {
  id: string;
  kind: NodeKind;
  title: string;
  desc: string[];
  line: number | null; // 0-based; where a click goes in the text
  rows?: DRow[]; // the lines of a block
  small?: boolean; // one variable of the state or the parameters, drawn as a small box (split mode)
  code?: string; // a box of its own (split mode) shows its line as written, in code style
}

export interface DEdge {
  from: string; // the id of a node, or of a row of a block
  to: string;
  label: string;
}

export interface Diagram {
  nodes: DNode[];
  edges: DEdge[];
  /** Order the layout must keep but nothing is drawn for: the equations come before the update block. */
  constraints: { from: string; to: string }[];
  /** Split off: the boxes go in fixed columns (diagram-columns.ts) instead of the layers of the flow. */
  columns?: boolean;
}

/** The node each row is in (a node is its own owner). */
export function owners(d: Pick<Diagram, "nodes">): Map<string, string> {
  const out = new Map<string, string>();
  for (const n of d.nodes) {
    out.set(n.id, n.id);
    for (const r of n.rows ?? []) out.set(r.id, n.id);
  }
  return out;
}

export interface DiagramOptions {
  /** One small box per variable of the state and of the parameters, instead of one box for each of the two. */
  split?: boolean;
  /** The inputs, the state and the parameters with their types and values (default), or only their names. */
  details?: boolean;
}

export function buildDiagram(text: string, options: DiagramOptions = {}): Diagram {
  const split = options.split === true;
  const details = options.details !== false;
  const blocks = blocksOf(text);
  const decls = declarations(text);
  const nodes: DNode[] = [];
  const merged = new Map<string, DEdge>();
  const edges = (): DEdge[] => [...merged.values()];
  const edge = (from: string, to: string, label: string): void => {
    const key = `${from}>${to}`;
    const known = merged.get(key);
    if (!known) merged.set(key, { from, to, label });
    else if (label && !known.label.split(", ").includes(label)) known.label += `, ${label}`;
  };

  // -- the nodes -------------------------------------------------------------------------------
  const inputs = decls.filter((d) => d.kind === "input");
  const sourceLines = text.split("\n");
  const sourceOf = (line: number, fallback: string): string =>
    (sourceLines[line] ?? "").replace(/\s+#.*$/, "").trim() || fallback;
  /** The line of a variable as written, or only its name when the details are off. */
  const declared = (d: { name: string; line: number }, fallback: string): string =>
    details ? sourceOf(d.line, fallback) : d.name;
  if (split) {
    for (const d of inputs)
      nodes.push({
        id: `in:${d.name}`,
        kind: "input",
        title: d.name,
        desc: [d.value ?? ""].filter(Boolean),
        line: d.line,
        code: declared(d, `${d.name} <- ${d.value ?? ""}`),
      });
  } else if (inputs.length) {
    // one block, a row for each port: the arrows start at the row of the port
    const rows: DRow[] = inputs.map((d) => ({
      id: `in:${d.name}`,
      text: declared(d, `${d.name} <- ${d.value ?? ""}`),
      depth: 0,
      kind: "stmt",
      line: d.line,
    }));
    const line = blocks.find((b) => b.name === "input")?.line ?? null;
    nodes.push({ id: "blk:input", kind: "input", title: "input:", desc: [], line, rows });
  }

  const equations = equationsOf(blocks);
  const kernels = new Map(equations.filter((e) => e.kind === "kernel").map((e) => [e.name, e]));
  const eqNodes: Equation[] = equations.filter((e) => e.kind !== "kernel");
  // Split: a kernel, an inline expression and an ODE are boxes of their own. Otherwise the equations are one box, a row for
  // each, like the update block; the ids of the rows are those of the boxes, so the arrows are the same.
  const equationIds = equations.map((e) => (e.kind === "kernel" ? `kernel:${e.name}` : `eq:${e.name}`));
  if (split) {
    for (const k of kernels.values())
      nodes.push({
        id: `kernel:${k.name}`,
        kind: "kernel",
        title: `kernel ${k.name}`,
        desc: [k.expr],
        line: k.line,
        code: sourceOf(k.line, `kernel ${k.name} = ${k.expr}`),
      });
    for (const e of eqNodes) {
      nodes.push({
        id: `eq:${e.name}`,
        kind: "eq",
        title: e.kind === "ode" ? `${e.name} =` : e.name,
        desc: [e.expr],
        line: e.line,
        code: sourceOf(e.line, `${e.name} = ${e.expr}`),
      });
    }
  } else if (equations.length) {
    const rows: DRow[] = equations.map((e, k) => ({
      id: equationIds[k],
      text: sourceOf(e.line, `${e.name} = ${e.expr}`),
      depth: 0,
      kind: "stmt",
      line: e.line,
    }));
    const header = blocks.find((b) => b.name === "equations");
    nodes.push({ id: "blk:equations", kind: "block", title: "equations:", desc: [], line: header?.line ?? null, rows });
  }

  const update = blocks.find((b) => b.name === "update");
  const EMIT = /^emit_spike\s*\(/;
  const MAX_ROWS = 80;
  /** The lines of a block as rows: nested by indentation, a header (`if ...:`) as a condition, emit_spike() marked. */
  const rowsOf = (lines: readonly SourceLine[], id: (k: number) => string, shift: number): DRow[] => {
    const levels = [...new Set(lines.map((l) => l.indent))].sort((a, b) => a - b);
    const rows: DRow[] = lines.slice(0, MAX_ROWS).map((l, k) => ({
      id: id(k),
      text: l.text.endsWith(":") ? l.text.slice(0, -1).trim() : l.text,
      depth: levels.indexOf(l.indent) + shift,
      kind: l.text.endsWith(":") ? "cond" : EMIT.test(l.text) ? "emit" : "stmt",
      line: l.n,
    }));
    if (lines.length > MAX_ROWS) {
      rows.push({
        id: id(MAX_ROWS),
        text: `… ${lines.length - MAX_ROWS} more lines`,
        depth: shift,
        kind: "stmt",
        line: lines[MAX_ROWS].n,
      });
    }
    return rows;
  };
  const updateLines = update?.body ?? [];
  const updateRows = rowsOf(updateLines, (k) => `up:${k}`, 0);
  if (updateRows.length) {
    nodes.push({ id: "blk:update", kind: "block", title: "update:", desc: [], line: update!.line, rows: updateRows });
  }
  const receives = blocks.filter((b) => b.name === "onReceive" || b.name === "onCondition");
  const handlerRows = receives.map((b, i) => {
    const header: DRow = { id: `rx:${i}`, text: `${b.name}(${b.args})`, depth: 0, kind: "cond", line: b.line };
    const rows = [header, ...rowsOf(b.body, (k) => `rx:${i}:${k + 1}`, 1)];
    nodes.push({ id: `blk:rx${i}`, kind: "block", title: "", desc: [], line: b.line, rows });
    return rows;
  });

  const output = blocks.find((b) => b.name === "output");
  if (output) {
    const written = output.body.map((l) => l.text).join(", ") || "output";
    if (split) {
      nodes.push({ id: "out", kind: "output", title: written, desc: ["output"], line: output.line, code: written });
    } else {
      // one block with the lines of the output block as rows; the first row is the end of the arrows to the output
      const lines = output.body.length ? output.body : [{ text: "output", n: output.line }];
      const rows: DRow[] = lines.map((l, k) => ({
        id: k === 0 ? "out" : `out:${k}`,
        text: l.text,
        depth: 0,
        kind: "stmt",
        line: l.n,
      }));
      nodes.push({ id: "blk:output", kind: "output", title: "output:", desc: [], line: output.line, rows });
    }
  }

  const variables = (block: string) => decls.filter((d) => d.block === block && d.kind === "variable");
  const stateVars = variables("state");
  const constants = [...variables("parameters"), ...variables("internals")];
  const declRow =
    (prefix: string) =>
    (d: (typeof constants)[number]): DRow => ({
      id: `${prefix}:${d.name}`,
      text: declared(d, `${d.name} ${d.value ?? d.type}`.trim()),
      depth: 0,
      kind: "stmt",
      line: d.line,
    });
  if (split) {
    const small = (prefix: string, kind: "state" | "params") => (d: (typeof constants)[number]) =>
      nodes.push({
        id: `${prefix}:${d.name}`,
        kind,
        title: d.name,
        desc: [d.value ?? d.type],
        line: d.line,
        small: true,
        code: declared(d, `${d.name} ${d.value ?? d.type}`.trim()),
      });
    stateVars.forEach(small("state", "state"));
    constants.forEach(small("param", "params"));
  } else {
    // one block each, a row per variable: the arrows end at the row of the variable
    const header = (name: string) => blocks.find((b) => b.name === name)?.line ?? null;
    if (stateVars.length)
      nodes.push({
        id: "blk:state",
        kind: "state",
        title: "state:",
        desc: [],
        line: header("state"),
        rows: stateVars.map(declRow("state")),
      });
    if (constants.length)
      nodes.push({
        id: "blk:params",
        kind: "params",
        title: "parameters:",
        desc: [],
        line: header("parameters"),
        rows: constants.map(declRow("param")),
      });
  }

  // -- the edges, from the names a piece of text uses ---------------------------------------------
  const inputNames = new Map(inputs.map((d) => [d.name, `in:${d.name}`]));
  const stateNames = new Set(stateVars.map((d) => d.name));
  const constantNames = new Set(constants.map((d) => d.name));
  const inlineIds = new Map(eqNodes.filter((e) => e.kind === "inline").map((e) => [e.name, `eq:${e.name}`]));

  /** An arrow from each variable of the state or the parameters (a box of its own, or a row of the block). */
  const from = (kind: "state" | "param", used: string[], target: string): void => {
    for (const n of used) edge(`${kind}:${n}`, target, "");
  };

  const feed = (target: string, used: Set<string>, reads: { inputs: boolean; state: boolean }): void => {
    if (reads.inputs)
      for (const [n, id] of inputNames)
        if (used.has(n)) edge(id, target, inputs.find((d) => d.name === n)?.value?.includes("spike") ? "spikes" : "");
    for (const [n, id] of inlineIds) if (id !== target && used.has(n)) edge(id, target, n);
    if (reads.state)
      from(
        "state",
        [...stateNames].filter((n) => used.has(n)),
        target,
      );
    from(
      "param",
      [...constantNames].filter((n) => used.has(n)),
      target,
    );
  };
  // what a kernel uses (the time constants), and what an inline or an ODE convolves with and reads
  for (const k of kernels.values()) feed(`kernel:${k.name}`, identifiers(k.expr), { inputs: false, state: false });
  for (const e of eqNodes) {
    const used = identifiers(e.expr);
    for (const k of kernels.keys()) if (used.has(k)) edge(`kernel:${k}`, `eq:${e.name}`, "convolve");
    feed(`eq:${e.name}`, used, { inputs: true, state: true });
  }

  /** An arrow into each variable of the state. */
  const to = (kind: "state", source: string, variables: string[]): void => {
    for (const n of variables) edge(source, `${kind}:${n}`, "");
  };

  const odes = eqNodes.filter((e) => e.kind === "ode");

  /** The state and the parameters a piece of text uses, and the state it assigns. */
  const reads = (id: string, text: string, readsState: boolean): void =>
    feed(id, identifiers(text), { inputs: false, state: readsState });
  const writes = (id: string, text: string): void => {
    const written = [...text.matchAll(/^\s*([A-Za-z_]\w*)\s*(?:[-+*/]?=)(?!=)/gm)]
      .map((m) => m[1])
      .filter((n) => stateNames.has(n));
    to("state", id, [...new Set(written)]);
  };
  /** integrate_odes() takes the ODEs in and moves their variables in the state; emit_spike() leaves by the output. */
  const calls = (id: string, text: string): void => {
    const used = identifiers(text);
    if (used.has("integrate_odes")) {
      // integrate_odes() integrates all the ODEs, integrate_odes(a, b) only those of a and b
      const listed = (/integrate_odes\s*\(([^)]*)\)/.exec(text)?.[1] ?? "")
        .split(",")
        .map((n) => n.trim())
        .filter(Boolean);
      const moved = odes.filter((o) => !listed.length || listed.includes(o.name.replace(/'+$/, "")));
      for (const o of moved) edge(`eq:${o.name}`, id, "d/dt");
      to(
        "state",
        id,
        moved.map((o) => o.name.replace(/'+$/, "")).filter((n) => stateNames.has(n)),
      );
    }
    if (used.has("emit_spike") && output) edge(id, "out", "spike");
  };

  /**
   * The rows of a block. What a line of the block itself (not nested) does hangs on that row: a statement reads, writes and
   * calls on its own row; an if/else row takes what is used anywhere under it (the parameters, the state its lines assign), and
   * its condition reads the state. A nested row only shows its calls (integrate_odes(), emit_spike()), so that the arrows
   * stay few.
   */
  const wireBlock = (
    rows: readonly DRow[],
    lines: readonly string[],
    indents: readonly number[],
    first: number,
  ): void => {
    const top = Math.min(...indents.slice(first));
    for (let k = first; k < rows.length; k++) {
      const row = rows[k];
      if (row.line === null || k >= lines.length || k >= MAX_ROWS) continue; // not the "more lines" row
      const isTop = indents[k] === top;
      if (row.kind === "cond") {
        const end = indents.findIndex((x, j) => j > k && x <= indents[k]);
        const under = lines.slice(k, end < 0 ? lines.length : end).join("\n");
        if (isTop) {
          reads(row.id, under, false);
          writes(row.id, under);
        }
        reads(row.id, row.text, /^(if|elif|while)\b/.test(row.text));
      } else if (isTop) {
        reads(row.id, lines[k], false);
        writes(row.id, lines[k]);
        calls(row.id, lines[k]);
      } else {
        calls(row.id, lines[k]);
      }
    }
  };
  wireBlock(
    updateRows,
    updateLines.map((l) => l.text),
    updateLines.map((l) => l.indent),
    0,
  );
  receives.forEach((b, i) => {
    const rows = handlerRows[i];
    const head = `rx:${i}`;
    for (const arg of b.args.split(",").map((a) => a.trim())) {
      if (inputNames.has(arg)) edge(inputNames.get(arg)!, head, "spikes");
    }
    reads(head, b.args, true); // the condition of onCondition uses state and parameters
    // each line of the body wires on its own row, like the update block: what it reads comes in, what it assigns leaves
    wireBlock(
      rows.slice(1),
      b.body.map((l) => l.text),
      b.body.map((l) => l.indent),
      0,
    );
  });

  // The equations come before the update block and the handlers, in the picture: they are all laid out below them.
  const ids = new Set(equationIds);
  const feedsEquation = new Set(
    edges()
      .filter((e) => ids.has(e.from) && ids.has(e.to))
      .map((e) => e.from),
  );
  const lastEquations = equationIds.filter((id) => !feedsEquation.has(id)); // the ODEs, and whatever nothing builds on
  const constraints: Diagram["constraints"] = [];
  for (const eq of lastEquations)
    for (const block of nodes.filter((n) => n.kind === "block" && n.id !== "blk:equations"))
      constraints.push({ from: eq, to: block.id });

  return { nodes, edges: edges(), constraints, columns: !split };
}
