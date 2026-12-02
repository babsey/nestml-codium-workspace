// The diagram as Mermaid flowchart text, to paste into a README or a wiki. Boxes get a shape by kind (a stadium for the
// spike, a cylinder for the state and the parameters), the colours of the diagram, and the arrows keep their labels.

import type { DNode, Diagram, NodeKind } from "./diagram-model";

const FILL: Record<NodeKind, [string, string]> = {
  input: ["#e8eef9", "#9db4de"],
  output: ["#e8eef9", "#9db4de"],
  eq: ["#efe6fb", "#bda3ea"],
  update: ["#dcecfb", "#98c1ea"],
  emit: ["#dcecfb", "#98c1ea"],
  params: ["#fdf0cf", "#dcb957"],
  state: ["#dcf3ec", "#7fc4ae"],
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
  const ids = new Map(d.nodes.map((n, i) => [n.id, `n${i}`]));
  const lines = [`flowchart ${direction}`];
  for (const n of d.nodes) lines.push(`    ${shape(n, ids.get(n.id)!)}`);
  for (const e of d.edges) {
    const from = ids.get(e.from);
    const to = ids.get(e.to);
    if (!from || !to) continue;
    lines.push(e.label ? `    ${from} -->|"${escapeLabel(e.label)}"| ${to}` : `    ${from} --> ${to}`);
  }
  for (const kind of Object.keys(FILL) as NodeKind[]) {
    const members = d.nodes.filter((n) => n.kind === kind).map((n) => ids.get(n.id)!);
    if (!members.length) continue;
    lines.push(`    classDef ${kind} fill:${FILL[kind][0]},stroke:${FILL[kind][1]},color:#1f2328`);
    lines.push(`    class ${members.join(",")} ${kind}`);
  }
  return `${lines.join("\n")}\n`;
}
