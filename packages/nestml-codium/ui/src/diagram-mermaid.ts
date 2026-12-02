// The diagram as Mermaid flowchart text, to paste into a README or a wiki. Boxes get a shape by kind (a stadium for the
// spike, a cylinder for the state and the parameters), the colours of the diagram, and the arrows keep their labels.

import type { DNode, DRow, Diagram, NodeKind } from "./diagram-model";

const FILL: Record<NodeKind, [string, string]> = {
  input: ["#e8eef9", "#9db4de"],
  output: ["#e8eef9", "#9db4de"],
  kernel: ["#f8e6f2", "#d9a3cc"],
  eq: ["#eef5d6", "#a8c45c"],
  block: ["#fff1e2", "#e8a766"],
  params: ["#fdf0cf", "#dcb957"],
  state: ["#dcf3ec", "#7fc4ae"],
};
const BLOCK_STYLE = {
  equations: "fill:#eef5d6,stroke:#a8c45c",
  input: "fill:#e8eef9,stroke:#9db4de",
  output: "fill:#e8eef9,stroke:#9db4de",
  state: "fill:#dcf3ec,stroke:#7fc4ae",
  params: "fill:#fdf0cf,stroke:#dcb957",
  update: "fill:#fff1e2,stroke:#e8a766",
  handler: "fill:#e3f5f8,stroke:#6fc3d1",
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

/** A row of a block: a rectangle (the line of an if/else in bold), indented by `.` as Mermaid has no padding. */
function rowShape(r: DRow, id: string): string {
  const text = escapeLabel(r.text);
  return `${id}["${r.kind === "cond" ? `<b>${text}</b>` : text}"]`;
}

export function toMermaid(d: Diagram, direction: "TB" | "LR" = "TB"): string {
  const ids = new Map<string, string>();
  d.nodes.forEach((n, i) => {
    ids.set(n.id, n.rows ? `b${i}` : `n${i}`);
    (n.rows ?? []).forEach((r, k) => ids.set(r.id, `r${i}_${k}`));
  });
  const lines = [`flowchart ${direction}`];
  for (const n of d.nodes) {
    if (!n.rows) {
      lines.push(`    ${shape(n, ids.get(n.id)!)}`);
      continue;
    }
    // a block is a subgraph with a box for each of its lines, one under the other (the invisible links `~~~` stack them)
    lines.push(`    subgraph ${ids.get(n.id)}["${escapeLabel(n.title) || " "}"]`);
    lines.push("        direction TB");
    for (const r of n.rows ?? []) lines.push(`        ${rowShape(r, ids.get(r.id)!)}`);
    const rows = n.rows ?? [];
    for (let k = 1; k < rows.length; k++) lines.push(`        ${ids.get(rows[k - 1].id)} ~~~ ${ids.get(rows[k].id)}`);
    lines.push("    end");
  }
  for (const e of d.edges) {
    const from = ids.get(e.from);
    const to = ids.get(e.to);
    if (!from || !to) continue;
    lines.push(e.label ? `    ${from} -->|"${escapeLabel(e.label)}"| ${to}` : `    ${from} --> ${to}`);
  }
  for (const n of d.nodes.filter((x) => x.rows)) {
    const kind =
      n.id === "blk:equations"
        ? "equations"
        : n.id === "blk:input"
          ? "input"
          : n.id === "blk:output"
            ? "output"
            : n.id === "blk:state"
              ? "state"
              : n.id === "blk:params"
                ? "params"
                : n.id.startsWith("blk:rx")
                  ? "handler"
                  : "update";
    lines.push(`    style ${ids.get(n.id)} ${BLOCK_STYLE[kind]}`);
  }
  for (const kind of Object.keys(FILL) as NodeKind[]) {
    if (kind === "block") continue;
    const members = d.nodes.filter((n) => n.kind === kind && !n.rows).map((n) => ids.get(n.id)!);
    if (!members.length) continue;
    lines.push(`    classDef ${kind} fill:${FILL[kind][0]},stroke:${FILL[kind][1]},color:#1f2328`);
    lines.push(`    class ${members.join(",")} ${kind}`);
  }
  return `${lines.join("\n")}\n`;
}
