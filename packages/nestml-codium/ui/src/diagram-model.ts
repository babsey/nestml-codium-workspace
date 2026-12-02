// The workflow of a model as a graph: which input ports feed which equations, which equations feed the update steps,
// what the steps write back to the state and where a spike leaves. Built from the text alone (model-structure.ts and
// declarations.ts); it draws what is written, it never evaluates anything.

import { declarations } from "./declarations";
import { Equation, blocksOf, equationsOf, identifiers, stepsOf } from "./model-structure";

export type NodeKind = "input" | "output" | "eq" | "update" | "emit" | "params" | "state";

export interface DNode {
  id: string;
  kind: NodeKind;
  title: string;
  desc: string[];
  line: number | null; // 0-based; where a click goes in the text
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
  for (const e of eqNodes) {
    const used = [...identifiers(e.expr)].filter((n) => kernels.has(n));
    nodes.push({
      id: `eq:${e.name}`,
      kind: "eq",
      title: e.kind === "ode" ? `${e.name} =` : e.name,
      desc: [e.expr, ...used.map((k) => `kernel ${k} = ${kernels.get(k)!.expr}`)].slice(0, 4),
      line: e.line,
    });
  }

  const update = blocks.find((b) => b.name === "update");
  const steps = update ? stepsOf(update.body) : [];
  // `emit_spike()` inside an if/else or a block is a box of its own, so that the spike is seen leaving the model
  const EMIT = /^emit_spike\s*\(/;
  const emits = new Map<string, string>(); // the id of the box that holds it -> the id of the emit_spike() box
  const emitBox = (source: string, lines: string[], line: number): void => {
    const call = lines.find((l) => EMIT.test(l));
    if (call === undefined) return;
    emits.set(source, `emit:${source.replace(/^[a-z]+:/, "")}`);
    nodes.push({ id: emits.get(source)!, kind: "emit", title: call, desc: ["sends a spike"], line });
  };
  const emitAfter: (() => void)[] = []; // the emit boxes are added after the boxes they belong to
  steps.forEach((s, i) => {
    nodes.push({
      id: `up:${i}`,
      kind: "update",
      title: s.title,
      desc: s.desc.filter((l) => !EMIT.test(l)),
      line: s.line,
    });
    emitAfter.push(() => emitBox(`up:${i}`, s.desc, s.line));
  });
  const receives = blocks.filter((b) => b.name === "onReceive" || b.name === "onCondition");
  receives.forEach((b, i) => {
    const lines = b.body.map((l) => l.text);
    nodes.push({
      id: `rx:${i}`,
      kind: "update",
      title: `${b.name}(${b.args})`,
      desc: lines.filter((l) => !EMIT.test(l)).slice(0, 3),
      line: b.line,
    });
    emitAfter.push(() => emitBox(`rx:${i}`, lines, b.line));
  });
  emitAfter.forEach((add) => add());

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
  for (const e of eqNodes) {
    const used = identifiers(e.expr);
    for (const k of kernels.keys()) if (used.has(k)) for (const n of identifiers(kernels.get(k)!.expr)) used.add(n); // tau_syn of a kernel
    feed(`eq:${e.name}`, used, { inputs: true, state: true });
  }

  /** An arrow into the state: one for the group with the names on it, or one per variable. */
  const to = (kind: "state", source: string, variables: string[]): void => {
    if (!variables.length) return;
    if (split) for (const n of variables) edge(source, `${kind}:${n}`, "");
    else edge(source, kind, names(variables));
  };

  const odes = eqNodes.filter((e) => e.kind === "ode");

  /**
   * What a box of the update block (a step, onReceive, onCondition) reads and does: the names it uses, integrate_odes(),
   * the state it assigns, and the spike it emits.
   */
  const wire = (id: string, text: string, title: string, readsState: boolean): void => {
    const used = identifiers(text);
    feed(id, used, { inputs: false, state: readsState });
    if (used.has("integrate_odes")) {
      for (const o of odes) edge(`eq:${o.name}`, id, "d/dt");
      to(
        "state",
        id,
        odes.map((o) => o.name.replace(/'+$/, "")).filter((n) => !split || stateNames.has(n)),
      );
    }
    const written = [...text.matchAll(/^\s*([A-Za-z_]\w*)\s*(?:[-+*/]?=)(?!=)/gm)]
      .map((m) => m[1])
      .filter((n) => stateNames.has(n));
    to("state", id, [...new Set(written)]);
    const emit = emits.get(id);
    if (emit) edge(id, emit, /^if\b/.test(title) ? "yes" : "");
    else if (used.has("emit_spike") && output) edge(id, "out", "spike"); // `emit_spike()` as a step of its own
  };

  steps.forEach((s, i) => {
    const id = `up:${i}`;
    if (i > 0) edge(`up:${i - 1}`, id, /^(else|elif)\b/.test(s.title) ? "no" : "");
    wire(id, s.text, s.title, false);
  });
  if (output) for (const id of emits.values()) edge(id, "out", "spike");
  receives.forEach((b, i) => {
    const id = `rx:${i}`;
    for (const arg of b.args.split(",").map((a) => a.trim())) {
      if (inputNames.has(arg)) edge(inputNames.get(arg)!, id, "spikes");
    }
    // the condition of onCondition and the body both use state and parameters
    wire(id, `${b.args}\n${b.body.map((l) => l.text).join("\n")}`, "", true);
  });

  return { nodes, edges: [...merged.values()] };
}
