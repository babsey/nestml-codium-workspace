// Where the diagram's boxes go and how the arrows run: a layered graph layout (dagre, the engine Mermaid's flowcharts
// use). It ranks the boxes along the data flow (inputs -> equations -> update steps -> output; the state and the
// parameters sit next to what reads them), orders each rank to cross as few arrows as it can, and routes every arrow
// around the boxes in between. The arrows that write back into the state go against the flow: they get a low weight, so
// the engine turns those round and not the arrows that read. The drawing runs top-down or left-right.
// Pure arithmetic: the view only draws what this returns.

import dagre from "@dagrejs/dagre";
import type { DEdge, DNode, Diagram } from "./diagram-model";
import { DrawnEdge, Path, Placed, routeEdges } from "./diagram-routes";

export type { DrawnEdge, Placed } from "./diagram-routes";
export type Direction = "TB" | "LR";

export const NODE_W = 208;
export const MARGIN = 24;
export const VAR_W = 116; // a variable of the state or the parameters, drawn alone (split mode)
const NODE_SEP = 36; // between boxes of one rank
const RANK_SEP = 64; // between ranks
const TITLE_H = 24;
const LINE_H = 16;
const PAD = 14;
const LABEL_H = 16;
const CHAR_W = 6.8; // an arrow's label: 11 px monospace
const FLOW_WEIGHT = 10;
const BACK_WEIGHT = 1; // an arrow that writes back into the state

export interface Layout {
  width: number;
  height: number;
  nodes: Placed[];
  edges: DrawnEdge[];
  manual: Set<string>; // the boxes the user put somewhere
  base: Map<DEdge, Path>; // the paths the engine found, for the arrows that are not at a moved box
}

export const heightOf = (n: DNode): number => PAD + TITLE_H + n.desc.length * LINE_H + PAD / 2;

/** A smooth path through the points the engine gave for an arrow (Catmull-Rom as cubic curves). */
export function smooth(points: readonly { x: number; y: number }[]): string {
  if (points.length < 2) return "";
  const r = (n: number) => Math.round(n * 10) / 10;
  let d = `M ${r(points[0].x)} ${r(points[0].y)}`;
  if (points.length === 2) return `${d} L ${r(points[1].x)} ${r(points[1].y)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] ?? p2;
    d += ` C ${r(p1.x + (p2.x - p0.x) / 6)} ${r(p1.y + (p2.y - p0.y) / 6)}, ${r(p2.x - (p3.x - p1.x) / 6)} ${r(p2.y - (p3.y - p1.y) / 6)}, ${r(p2.x)} ${r(p2.y)}`;
  }
  return d;
}

/** An arrow that writes back into the state (or one variable of it) from the update block. */
const isWriteBack = (e: DEdge, byId: Map<string, DNode>): boolean =>
  byId.get(e.to)?.kind === "state" && (byId.get(e.from)?.kind === "update" || byId.get(e.from)?.kind === "emit");

export function layoutDiagram(
  d: Diagram,
  options: { direction?: Direction; manual?: ReadonlyMap<string, { x: number; y: number }> } = {},
): Layout {
  const manual = options.manual ?? new Map();
  const g = new dagre.graphlib.Graph({ multigraph: true });
  g.setGraph({
    rankdir: options.direction ?? "TB",
    nodesep: NODE_SEP,
    ranksep: RANK_SEP,
    marginx: MARGIN,
    marginy: MARGIN,
    acyclicer: "greedy", // weighs the arrows: the light ones (writes back into the state) are turned round, not the reads
  });
  const byId = new Map(d.nodes.map((n) => [n.id, n]));
  for (const n of d.nodes) g.setNode(n.id, { width: n.small ? VAR_W : NODE_W, height: heightOf(n) });
  // An arrow that writes back into the state is given to the engine the other way round (state -> step) and with a low
  // weight: the state is then always above what writes it, and the arrow is drawn along that path, reversed.
  const reversed = new Set<DEdge>();
  d.edges.forEach((e, i) => {
    if (!byId.has(e.from) || !byId.has(e.to) || e.from === e.to) return;
    const back = isWriteBack(e, byId);
    if (back) reversed.add(e);
    const [v, w] = back ? [e.to, e.from] : [e.from, e.to];
    g.setEdge(
      v,
      w,
      {
        weight: back ? BACK_WEIGHT : FLOW_WEIGHT,
        ...(e.label ? { width: Math.ceil(e.label.length * CHAR_W) + 10, height: LABEL_H, labelpos: "c" as const } : {}),
      },
      `e${i}`,
    );
  });
  dagre.layout(g);

  const placed: Placed[] = d.nodes.map((n) => {
    const at = g.node(n.id);
    return { node: n, x: at.x - at.width / 2, y: at.y - at.height / 2, w: at.width, h: at.height };
  });
  const base = new Map<DEdge, Path>();
  d.edges.forEach((e, i) => {
    const back = reversed.has(e);
    const [v, w] = back ? [e.to, e.from] : [e.from, e.to];
    const laid = g.hasEdge(v, w, `e${i}`) ? g.edge(v, w, `e${i}`) : null;
    if (!laid?.points?.length) return;
    const points = back ? [...laid.points].reverse() : laid.points;
    const middle = points[Math.floor(points.length / 2)];
    base.set(e, { d: smooth(points), label: { x: laid.x ?? middle.x, y: laid.y ?? middle.y } });
  });
  const moved = new Set<string>();
  for (const p of placed) {
    const at = manual.get(p.node.id);
    if (at) {
      p.x = at.x;
      p.y = at.y;
      moved.add(p.node.id);
    }
  }
  const layout: Layout = { width: 0, height: 0, nodes: placed, edges: [], manual: moved, base };
  return measure(layout, d.edges);
}

/** The arrows and the size of the drawing for the places the boxes are in now. */
export function measure(layout: Layout, edges: readonly DEdge[]): Layout {
  layout.edges = routeEdges(layout.nodes, edges, layout.manual, layout.base);
  const right = Math.max(MARGIN, ...layout.nodes.map((p) => p.x + p.w));
  const bottom = Math.max(MARGIN, ...layout.nodes.map((p) => p.y + p.h));
  layout.width = right + MARGIN;
  layout.height = bottom + MARGIN;
  return layout;
}
