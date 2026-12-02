// The workflow of a model as a graph: which input ports feed which equations, which equations feed the update steps,
// what the steps write back to the state and where a spike leaves. Built from the text alone (model-structure.ts and
// declarations.ts); it draws what is written, it never evaluates anything.

import { declarations } from "./declarations";
import { Equation, SourceLine, blocksOf, equationsOf, identifiers, stepsOf } from "./model-structure";

export type NodeKind = "input" | "output" | "kernel" | "eq" | "update" | "emit" | "params" | "state" | "group";

export interface DNode {
  id: string;
  kind: NodeKind;
  title: string;
  desc: string[];
  line: number | null; // 0-based; where a click goes in the text
  parent?: string; // the group (frame) the box is in
  small?: boolean; // one variable of the state or the parameters, drawn as a small box (split mode)
}

export interface DEdge {
  from: string;
  to: string;
  label: string;
}

export interface Diagram {
  nodes: DNode[];
  edges: DEdge[];
  /** Order the layout must keep but nothing is drawn for: the end of one step comes before the start of the next. */
  constraints: { from: string; to: string }[];
}

const MAX_LABEL_NAMES = 3;
const MAX_VARIABLE_LINES = 4;

const names = (set: Iterable<string>): string => {
  const all = [...set];
  return all.length > MAX_LABEL_NAMES ? `${all.slice(0, MAX_LABEL_NAMES).join(", ")}, …` : all.join(", ");
};

/** `a b c d` -> two per line, at most MAX_VARIABLE_LINES lines. */
function packed(items: string[]): string[] {
  const lines: string[] = [];
  for (let i = 0; i < items.length && lines.length < MAX_VARIABLE_LINES; i += 2)
    lines.push(items.slice(i, i + 2).join(" · "));
  if (items.length > MAX_VARIABLE_LINES * 2) lines[lines.length - 1] += " …";
  return lines;
}

export interface DiagramOptions {
  /** One small box per variable of the state and of the parameters, instead of one box for each of the two. */
  split?: boolean;
}

export function buildDiagram(text: string, options: DiagramOptions = {}): Diagram {
  const split = options.split === true;
  const blocks = blocksOf(text);
  const decls = declarations(text);
  const nodes: DNode[] = [];
  const merged = new Map<string, DEdge>();
  const edge = (from: string, to: string, label: string): void => {
    const key = `${from}>${to}`;
    const known = merged.get(key);
    if (!known) merged.set(key, { from, to, label });
    else if (label && !known.label.split(", ").includes(label)) known.label += `, ${label}`;
  };

  // -- the nodes -------------------------------------------------------------------------------
  const inputs = decls.filter((d) => d.kind === "input");
  for (const d of inputs)
    nodes.push({
      id: `in:${d.name}`,
      kind: "input",
      title: d.name,
      desc: [d.value ?? ""].filter(Boolean),
      line: d.line,
    });

  const equations = equationsOf(blocks);
  const kernels = new Map(equations.filter((e) => e.kind === "kernel").map((e) => [e.name, e]));
  const eqNodes: Equation[] = equations.filter((e) => e.kind !== "kernel");
  // a kernel, an inline expression and an ODE are boxes of their own
  for (const k of kernels.values())
    nodes.push({ id: `kernel:${k.name}`, kind: "kernel", title: `kernel ${k.name}`, desc: [k.expr], line: k.line });
  for (const e of eqNodes) {
    nodes.push({
      id: `eq:${e.name}`,
      kind: "eq",
      title: e.kind === "ode" ? `${e.name} =` : e.name,
      desc: [e.expr],
      line: e.line,
    });
  }

  const update = blocks.find((b) => b.name === "update");
  const steps = update ? stepsOf(update.body) : [];
  const EMIT = /^emit_spike\s*\(/;
  const MAX_BODY = 20;
  type Body = { id: string; text: string; line: number };
  /** The statements nested under an if/else or in a block: a box each, in the frame of what they belong to. */
  const bodyBoxes = (prefix: string, lines: readonly SourceLine[], parent: string): Body[] => {
    const out: Body[] = [];
    let emits = 0;
    lines.slice(0, MAX_BODY).forEach((l, j) => {
      const emit = EMIT.test(l.text);
      const id = emit ? (emits++ === 0 ? `emit:${prefix}` : `emit:${prefix}:${j}`) : `st:${prefix}:${j}`;
      nodes.push({ id, kind: emit ? "emit" : "update", title: l.text, desc: [], line: l.n, parent });
      out.push({ id, text: l.text, line: l.n });
    });
    if (lines.length > MAX_BODY) {
      const id = `st:${prefix}:more`;
      nodes.push({
        id,
        kind: "update",
        title: `… ${lines.length - MAX_BODY} more lines`,
        desc: [],
        line: lines[MAX_BODY].n,
        parent,
      });
      out.push({ id, text: "", line: lines[MAX_BODY].n });
    }
    return out;
  };

  // the update block is a group; an if/else with a body is a group inside it, and so is each onCondition/onReceive
  if (update && steps.length)
    nodes.push({ id: "grp:update", kind: "group", title: "update:", desc: [], line: update.line });
  const bodies = new Map<number, Body[]>();
  const updateLeaves: { id: string; line: number }[] = []; // every box of the update block, to be stacked in the order of the code
  steps.forEach((s, i) => {
    const grouped = s.header && s.body.length > 0;
    if (grouped) nodes.push({ id: `grp:${i}`, kind: "group", title: "", desc: [], line: s.line, parent: "grp:update" });
    nodes.push({
      id: `up:${i}`,
      kind: "update",
      title: s.title,
      desc: grouped ? [] : s.desc,
      line: s.line,
      parent: grouped ? `grp:${i}` : "grp:update",
    });
    updateLeaves.push({ id: `up:${i}`, line: s.line });
    if (grouped) {
      bodies.set(i, bodyBoxes(String(i), s.body, `grp:${i}`));
      for (const b of bodies.get(i)!) updateLeaves.push({ id: b.id, line: b.line });
    }
  });
  const receives = blocks.filter((b) => b.name === "onReceive" || b.name === "onCondition");
  const rxBodies = new Map<number, Body[]>();
  receives.forEach((b, i) => {
    nodes.push({ id: `grp:rx${i}`, kind: "group", title: "", desc: [], line: b.line });
    nodes.push({
      id: `rx:${i}`,
      kind: "update",
      title: `${b.name}(${b.args})`,
      desc: [],
      line: b.line,
      parent: `grp:rx${i}`,
    });
    rxBodies.set(i, bodyBoxes(`rx${i}`, b.body, `grp:rx${i}`));
  });

  const output = blocks.find((b) => b.name === "output");
  if (output)
    nodes.push({
      id: "out",
      kind: "output",
      title: output.body.map((l) => l.text).join(", ") || "output",
      desc: ["output"],
      line: output.line,
    });

  const variables = (block: string) => decls.filter((d) => d.block === block && d.kind === "variable");
  const stateVars = variables("state");
  const constants = [...variables("parameters"), ...variables("internals")];
  const describe = (d: (typeof constants)[number]) => `${d.name} ${d.value ?? d.type}`.trim();
  if (split) {
    for (const d of stateVars)
      nodes.push({
        id: `state:${d.name}`,
        kind: "state",
        title: d.name,
        desc: [d.value ?? d.type],
        line: d.line,
        small: true,
      });
    for (const d of constants)
      nodes.push({
        id: `param:${d.name}`,
        kind: "params",
        title: d.name,
        desc: [d.value ?? d.type],
        line: d.line,
        small: true,
      });
  } else {
    if (stateVars.length) {
      nodes.push({
        id: "state",
        kind: "state",
        title: "state",
        desc: packed(stateVars.map(describe)),
        line: blocks.find((b) => b.name === "state")?.line ?? null,
      });
    }
    if (constants.length) {
      nodes.push({
        id: "params",
        kind: "params",
        title: "parameters",
        desc: packed(constants.map(describe)),
        line: blocks.find((b) => b.name === "parameters")?.line ?? null,
      });
    }
  }

  // -- the edges, from the names a piece of text uses ---------------------------------------------
  const inputNames = new Map(inputs.map((d) => [d.name, `in:${d.name}`]));
  const stateNames = new Set(stateVars.map((d) => d.name));
  const constantNames = new Set(constants.map((d) => d.name));
  const inlineIds = new Map(eqNodes.filter((e) => e.kind === "inline").map((e) => [e.name, `eq:${e.name}`]));

  /** An arrow from the state or the parameters: one for the group with the names on it, or one per variable. */
  const from = (kind: "state" | "param", used: string[], target: string): void => {
    if (!used.length) return;
    if (split) for (const n of used) edge(`${kind}:${n}`, target, "");
    else edge(kind === "state" ? "state" : "params", target, names(used));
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

  /** An arrow into the state: one for the group with the names on it, or one per variable. */
  const to = (kind: "state", source: string, variables: string[]): void => {
    if (!variables.length) return;
    if (split) for (const n of variables) edge(source, `${kind}:${n}`, "");
    else edge(source, kind, names(variables));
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
      for (const o of odes) edge(`eq:${o.name}`, id, "d/dt");
      to(
        "state",
        id,
        odes.map((o) => o.name.replace(/'+$/, "")).filter((n) => !split || stateNames.has(n)),
      );
    }
    if (used.has("emit_spike") && output && !id.startsWith("emit:")) edge(id, "out", "spike"); // an emit_spike() among other statements
  };

  /**
   * A group (an if/else with a body, an onCondition block): what the group as a whole reads and writes hangs on its
   * header, so that the statements inside it only show the flow. *condition* is what the header itself reads.
   */
  const group = (
    head: string,
    body: Body[],
    lines: readonly string[],
    condition: string,
    readsState: boolean,
    first: string,
  ): void => {
    reads(head, lines.join("\n"), false); // the parameters used anywhere in the group
    if (readsState) reads(head, condition, true);
    writes(head, lines.join("\n"));
    let previous = head;
    body.forEach((b, j) => {
      edge(previous, b.id, j === 0 ? first : "");
      calls(b.id, b.text);
      previous = b.id;
    });
  };

  const constraints: Diagram["constraints"] = [];
  steps.forEach((s, i) => {
    const head = `up:${i}`;
    if (i > 0) edge(`up:${i - 1}`, head, /^(else|elif)\b/.test(s.title) ? "no" : "");
    const body = bodies.get(i);
    if (body) {
      const condition = /^(if|elif|while)\b/.test(s.title);
      group(
        head,
        body,
        [s.title, ...s.body.map((l) => l.text)],
        s.title,
        condition,
        /^(if|elif)\b/.test(s.title) ? "yes" : "",
      );
    } else {
      reads(head, s.text, false);
      writes(head, s.text);
      calls(head, s.text);
    }
  });
  // Every box of the update block comes below the one before it, in the order of the code (a column, one box a line); so does
  // each onCondition/onReceive block. Nothing is drawn for this: it is an order the layout keeps.
  const stack = (leaves: { id: string; line: number }[]): void => {
    const sorted = [...leaves].sort((a, b) => a.line - b.line);
    for (let k = 1; k < sorted.length; k++) constraints.push({ from: sorted[k - 1].id, to: sorted[k].id });
  };
  stack(updateLeaves);
  for (const n of nodes) if (n.kind === "emit" && output) edge(n.id, "out", "spike");
  receives.forEach((b, i) => {
    const head = `rx:${i}`;
    for (const arg of b.args.split(",").map((a) => a.trim())) {
      if (inputNames.has(arg)) edge(inputNames.get(arg)!, head, "spikes");
    }
    // the condition of onCondition uses state and parameters
    group(head, rxBodies.get(i) ?? [], [b.args, ...b.body.map((l) => l.text)], b.args, true, "");
    stack([{ id: head, line: b.line }, ...(rxBodies.get(i) ?? [])]);
  });

  return { nodes, edges: [...merged.values()], constraints };
}
