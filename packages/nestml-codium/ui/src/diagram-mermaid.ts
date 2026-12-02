// The diagram as Mermaid flowchart text, to paste into a README or a wiki. Boxes get a shape by kind (a stadium for the
// spike, a cylinder for the state and the parameters), the colours of the diagram, and the arrows keep their labels.

import type { DNode, Diagram, NodeKind } from "./diagram-model";

const FILL: Record<NodeKind, [string, string]> = {
  input: ["#e8eef9", "#9db4de"],
  output: ["#e8eef9", "#9db4de"],
  kernel: ["#f8e6f2", "#d9a3cc"],
  eq: ["#efe6fb", "#bda3ea"],
  update: ["#dcecfb", "#98c1ea"],
  emit: ["#d9efe3", "#7cc3a0"],
  params: ["#fdf0cf", "#dcb957"],
  state: ["#dcf3ec", "#7fc4ae"],
  group: ["none", "#6b7280"],
};

const MAX_LINE = 48;

/** Text inside a quoted Mermaid label: quotes and angle brackets as the entity codes Mermaid reads. */
export function escapeLabel(text: string): string {
  const cut = text.length > MAX_LINE ? `${text.slice(0, MAX_LINE - 1)}…` : text;
  return cut
    .replace(/"/g, "#quot;")
    .replace(/</g, "#lt;")
    .replace(/>/g, "#gt;")
    .replace(/[\r\n]+/g, " ");
}

function shape(n: DNode, id: string): string {
  const text = [n.title, ...n.desc].map(escapeLabel).join("<br/>");
  switch (n.kind) {
    case "output":
    case "emit":
      return `${id}(["${text}"])`;
    case "state":
    case "params":
      return `${id}[("${text}")]`;
    case "input":
      return `${id}[/"${text}"/]`;
    default:
      return `${id}["${text}"]`;
  }
}

export function toMermaid(d: Diagram, direction: "TB" | "LR" = "TB"): string {
  const ids = new Map(d.nodes.map((n, i) => [n.id, n.kind === "group" ? `g${i}` : `n${i}`]));
  const known = new Set(d.nodes.map((n) => n.id));
  const children = new Map<string | undefined, DNode[]>();
  for (const n of d.nodes) {
    const parent = n.parent && known.has(n.parent) ? n.parent : undefined;
    children.set(parent, [...(children.get(parent) ?? []), n]);
  }
  const lines = [`flowchart ${direction}`];
  /** A box, or a group as a subgraph with what is in it (an if with its statements, the update block). */
  const emit = (n: DNode, indent: string): void => {
    if (n.kind !== "group") return void lines.push(`${indent}${shape(n, ids.get(n.id)!)}`);
    lines.push(`${indent}subgraph ${ids.get(n.id)}["${escapeLabel(n.title) || " "}"]`);
    for (const c of children.get(n.id) ?? []) emit(c, `${indent}    `);
    lines.push(`${indent}end`);
  };
  for (const n of children.get(undefined) ?? []) emit(n, "    ");
  for (const e of d.edges) {
    const from = ids.get(e.from);
    const to = ids.get(e.to);
    if (!from || !to) continue;
    lines.push(e.label ? `    ${from} -->|"${escapeLabel(e.label)}"| ${to}` : `    ${from} --> ${to}`);
  }
  for (const n of d.nodes.filter((x) => x.kind === "group")) {
    lines.push(`    style ${ids.get(n.id)} fill:none,stroke:#6b7280,stroke-dasharray:5 4`);
  }
  for (const kind of Object.keys(FILL) as NodeKind[]) {
    if (kind === "group") continue;
    const members = d.nodes.filter((n) => n.kind === kind).map((n) => ids.get(n.id)!);
    if (!members.length) continue;
    lines.push(`    classDef ${kind} fill:${FILL[kind][0]},stroke:${FILL[kind][1]},color:#1f2328`);
    lines.push(`    class ${members.join(",")} ${kind}`);
  }
  return `${lines.join("\n")}\n`;
}
