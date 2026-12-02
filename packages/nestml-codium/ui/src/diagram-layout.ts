// Where the diagram's boxes go and how the arrows run. The flow (inputs -> kernels, equations -> update steps -> output)
// is laid out by dagre, the layered layout engine Mermaid's flowcharts use: it ranks the boxes along the data flow, orders
// each rank to cross as few arrows as it can, and routes every arrow around the boxes in between. The inputs come first and
// the outputs last (two invisible boxes at the ends see to it). The state and the parameters are not part of that order: each
// is put in the free spot nearest to the boxes that use it, beside one of them. The drawing runs top-down or left-right.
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
const CONSTRAINT_WEIGHT = 50; // the order of the update block, one box under the other: heavy, so they stay in one column
const PIN_WEIGHT = 100; // an input to the start, an output to the end
const KEEP_WEIGHT = 0.5; // every other box of the flow: not before the inputs, not after the outputs

export interface Layout {
  /** The extent of the drawing (boxes, frames and arrows) and where it starts: arrows may run outside the boxes. */
  width: number;
  height: number;
  originX: number;
  originY: number;
  nodes: Placed[];
  edges: DrawnEdge[];
  manual: Set<string>; // the boxes the user put somewhere
  base: Map<DEdge, Path>; // the paths the engine found, for the arrows that are not at a moved box
}

const START = "\u0000start"; // the invisible boxes at the two ends
const END = "\u0000end";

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

/** The state and the parameters (and one variable of them): they take no place in the flow. */
export const isFree = (n: DNode | undefined): boolean => n?.kind === "state" || n?.kind === "params";

/**
 * The rule of the picture: the inputs come first (left, or top) and the outputs last. Two invisible boxes do it: a start
 * with a heavy tie to each input, an end with a heavy tie from each output. A box of the flow that nothing leads into (a
 * kernel, the first step) gets a light tie from the start, and one that leads nowhere a light tie to the end, so nothing
 * of the flow comes before the inputs or after the outputs. Only the sources and the sinks are tied: a tie to every box would
 * make long edges, and every long edge makes room for itself in each rank it crosses.
 */
function anchorEnds(g: InstanceType<typeof dagre.graphlib.Graph>, d: Diagram): void {
  const free = (n: DNode) => isFree(n) || n.kind === "group";
  const flow = d.nodes.filter((n) => !free(n));
  const inFlow = new Set(flow.map((n) => n.id));
  const links = [...d.edges, ...d.constraints].filter((e) => inFlow.has(e.from) && inFlow.has(e.to) && e.from !== e.to);
  const led = new Set(links.map((e) => e.to)); // has something before it
  const leads = new Set(links.map((e) => e.from)); // has something after it
  if (d.nodes.some((n) => n.kind === "input")) {
    g.setNode(START, { width: 0, height: 0 });
    for (const n of flow.filter((x) => !led.has(x.id))) {
      g.setEdge(START, n.id, { weight: n.kind === "input" ? PIN_WEIGHT : KEEP_WEIGHT, minlen: 1 }, `start:${n.id}`);
    }
  }
  if (d.nodes.some((n) => n.kind === "output")) {
    g.setNode(END, { width: 0, height: 0 });
    for (const n of flow.filter((x) => !leads.has(x.id))) {
      g.setEdge(n.id, END, { weight: n.kind === "output" ? PIN_WEIGHT : KEEP_WEIGHT, minlen: 1 }, `end:${n.id}`);
    }
  }
}

export function layoutDiagram(
  d: Diagram,
  options: { direction?: Direction; manual?: ReadonlyMap<string, { x: number; y: number }> } = {},
): Layout {
  const manual = options.manual ?? new Map();
  const g = new dagre.graphlib.Graph({ multigraph: true, compound: true });
  g.setGraph({
    rankdir: options.direction ?? "TB",
    nodesep: NODE_SEP,
    ranksep: RANK_SEP,
    marginx: MARGIN,
    marginy: MARGIN,
    align: "UL", // one alignment, not the mean of four: a chain of heavy edges comes out as a straight column
  });
  // The state and the parameters are not in the layered layout: they take no place in the order of the flow. They are put
  // next to what uses them afterwards (`placeFree`).
  const laid = d.nodes.filter((n) => !isFree(n));
  const inGraph = new Set(laid.map((n) => n.id));
  // a group is a cluster: the engine keeps its members together; its frame is fitted around them afterwards
  for (const n of laid) g.setNode(n.id, n.kind === "group" ? {} : { width: NODE_W, height: heightOf(n) });
  for (const n of laid) if (n.parent && inGraph.has(n.parent)) g.setParent(n.id, n.parent);
  d.edges.forEach((e, i) => {
    if (!inGraph.has(e.from) || !inGraph.has(e.to) || e.from === e.to) return;
    g.setEdge(
      e.from,
      e.to,
      {
        weight: FLOW_WEIGHT,
        ...(e.label ? { width: Math.ceil(e.label.length * CHAR_W) + 10, height: LABEL_H, labelpos: "c" as const } : {}),
      },
      `e${i}`,
    );
  });
  d.constraints.forEach((c, i) => {
    if (inGraph.has(c.from) && inGraph.has(c.to))
      g.setEdge(c.from, c.to, { weight: CONSTRAINT_WEIGHT, minlen: 1 }, `c${i}`);
  });
  anchorEnds(g, d);
  dagre.layout(g);

  const placed: Placed[] = laid.map((n) => {
    if (n.kind === "group") return { node: n, x: 0, y: 0, w: 0, h: 0 }; // fitted round its members by `measure`
    const at = g.node(n.id);
    return { node: n, x: at.x - at.width / 2, y: at.y - at.height / 2, w: at.width, h: at.height };
  });
  const base = new Map<DEdge, Path>();
  d.edges.forEach((e, i) => {
    const edge = g.hasEdge(e.from, e.to, `e${i}`) ? g.edge(e.from, e.to, `e${i}`) : null;
    if (!edge?.points?.length) return;
    const middle = edge.points[Math.floor(edge.points.length / 2)];
    base.set(e, { d: smooth(edge.points), label: { x: edge.x ?? middle.x, y: edge.y ?? middle.y } });
  });
  alignColumns(d, placed, base, options.direction ?? "TB");
  fitGroups(placed);
  placeFree(d, placed, d.nodes.filter(isFree));
  const moved = new Set<string>();
  for (const p of placed) {
    const at = manual.get(p.node.id);
    if (at) {
      p.x = at.x;
      p.y = at.y;
      moved.add(p.node.id);
    }
  }
  const layout: Layout = { width: 0, height: 0, originX: 0, originY: 0, nodes: placed, edges: [], manual: moved, base };
  return measure(layout, d.edges);
}

/**
 * The boxes of the update block (and of each onCondition/onReceive block) are one column, exactly: dagre keeps a chain
 * straight only to within a few pixels. They are moved onto their common line, and the arrows at them are routed again
 * (the paths the engine found were for the old places).
 */
function alignColumns(d: Diagram, placed: Placed[], base: Map<DEdge, Path>, direction: Direction): void {
  const byId = new Map(placed.map((p) => [p.node.id, p]));
  const top = (p: Placed): string | undefined => {
    for (let q = p.node.parent; q; q = byId.get(q)?.node.parent)
      if (q === "grp:update" || q.startsWith("grp:rx")) return q;
    return undefined;
  };
  const columns = new Map<string, Placed[]>();
  for (const p of placed) {
    const owner = top(p);
    if (owner && (p.node.kind === "update" || p.node.kind === "emit"))
      columns.set(owner, [...(columns.get(owner) ?? []), p]);
  }
  const moved = new Set<string>();
  for (const members of columns.values()) {
    if (members.length < 2) continue;
    const along = (p: Placed) => (direction === "TB" ? p.x + p.w / 2 : p.y + p.h / 2);
    const line = members.reduce((sum, p) => sum + along(p), 0) / members.length;
    for (const p of members) {
      if (Math.abs(along(p) - line) < 0.01) continue;
      if (direction === "TB") p.x = line - p.w / 2;
      else p.y = line - p.h / 2;
      moved.add(p.node.id);
    }
  }
  for (const e of d.edges) if (moved.has(e.from) || moved.has(e.to)) base.delete(e);
}

const FREE_GAP = 14; // the least room between a free box and anything else
const FREE_STEP = 12; // the grid the free spot is looked for on
const FREE_REACH = 60; // steps in each direction
const SIDEWAYS = 1.6; // a step up or down is worth this many steps sideways: beside is nearer than above

/** The spots round a point, nearest first (beside before above or below). Always the same list. */
const SPOTS: { dx: number; dy: number }[] = (() => {
  const all: { dx: number; dy: number; cost: number }[] = [];
  for (let i = -FREE_REACH; i <= FREE_REACH; i++) {
    for (let j = -FREE_REACH; j <= FREE_REACH; j++) {
      all.push({
        dx: i * FREE_STEP,
        dy: j * FREE_STEP,
        cost: Math.abs(i) + SIDEWAYS * Math.abs(j) + (i > 0 ? 0.01 : 0),
      }); // left first
    }
  }
  return all.sort((a, b) => a.cost - b.cost);
})();

/**
 * Put the state and the parameters where they are needed: each in the free spot nearest to one of the boxes that use it
 * (the one nearest the middle of them all), right beside it, whatever the order of the flow. A box with nothing to join goes in the corner.
 * What is in the way: every box and every frame already placed.
 */
function placeFree(d: Diagram, placed: Placed[], free: DNode[]): void {
  const byId = new Map(placed.map((p) => [p.node.id, p]));
  const joined = (id: string): Placed[] =>
    d.edges
      .flatMap((e) => (e.from === id ? [e.to] : e.to === id ? [e.from] : []))
      .map((other) => byId.get(other))
      .filter((p): p is Placed => p !== undefined && !isFree(p.node));
  const wanted = free.map((node) => {
    const users = joined(node.id);
    const w = node.small ? VAR_W : NODE_W;
    const h = heightOf(node);
    // beside the user that is nearest the middle of all its users: a spot between users far apart is near none of them
    const mx = users.reduce((sum, u) => sum + u.x + u.w / 2, 0) / (users.length || 1);
    const my = users.reduce((sum, u) => sum + u.y + u.h / 2, 0) / (users.length || 1);
    const anchor = users.reduce<Placed | undefined>(
      (best, u) =>
        !best ||
        Math.hypot(u.x + u.w / 2 - mx, u.y + u.h / 2 - my) <
          Math.hypot(best.x + best.w / 2 - mx, best.y + best.h / 2 - my)
          ? u
          : best,
      undefined,
    );
    const cx = anchor ? anchor.x + anchor.w / 2 : MARGIN + w / 2;
    const cy = anchor ? anchor.y + anchor.h / 2 : MARGIN + h / 2;
    return { node, w, h, x: cx - w / 2, y: cy - h / 2 };
  });
  wanted.sort((a, b) => a.y - b.y || a.x - b.x); // the same every time
  const hits = (x: number, y: number, w: number, h: number): boolean =>
    placed.some(
      (p) =>
        p.w > 0 &&
        x < p.x + p.w + FREE_GAP &&
        x + w + FREE_GAP > p.x &&
        y < p.y + p.h + FREE_GAP &&
        y + h + FREE_GAP > p.y,
    );
  for (const item of wanted) {
    const spot = SPOTS.find((s) => !hits(item.x + s.dx, item.y + s.dy, item.w, item.h)) ?? { dx: 0, dy: 0 };
    placed.push({ node: item.node, x: item.x + spot.dx, y: item.y + spot.dy, w: item.w, h: item.h });
  }
}

/** The arrows and the size of the drawing for the places the boxes are in now. */
export function measure(layout: Layout, edges: readonly DEdge[]): Layout {
  fitGroups(layout.nodes);
  layout.edges = routeEdges(layout.nodes, edges, layout.manual, layout.base);
  const xs = layout.nodes.flatMap((p) => [p.x, p.x + p.w]);
  const ys = layout.nodes.flatMap((p) => [p.y, p.y + p.h]);
  for (const e of layout.edges) {
    const n = (e.d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
    for (let i = 0; i + 1 < n.length; i += 2) {
      xs.push(n[i]);
      ys.push(n[i + 1]);
    }
  }
  const left = Math.min(MARGIN, ...xs) - MARGIN;
  const top = Math.min(MARGIN, ...ys) - MARGIN;
  layout.originX = left;
  layout.originY = top;
  layout.width = Math.max(MARGIN, ...xs) + MARGIN - left;
  layout.height = Math.max(MARGIN, ...ys) + MARGIN - top;
  return layout;
}

const GROUP_PAD = 16;
const GROUP_TITLE = 22; // room for the title of a group that has one

/** The frame of every group: around its members (which may be groups themselves), so it follows a box that was moved. */
export function fitGroups(nodes: Placed[]): void {
  const byId = new Map(nodes.map((p) => [p.node.id, p]));
  const members = new Map<string, Placed[]>();
  for (const p of nodes) if (p.node.parent) members.set(p.node.parent, [...(members.get(p.node.parent) ?? []), p]);
  const depth = (p: Placed): number => {
    let d = 0;
    for (let q = p; q.node.parent && byId.has(q.node.parent); q = byId.get(q.node.parent)!) d += 1;
    return d;
  };
  for (const g of nodes.filter((p) => p.node.kind === "group").sort((a, b) => depth(b) - depth(a))) {
    const inside = members.get(g.node.id) ?? [];
    if (!inside.length) continue;
    const head = g.node.title ? GROUP_TITLE : 0;
    const left = Math.min(...inside.map((m) => m.x));
    const top = Math.min(...inside.map((m) => m.y));
    g.x = left - GROUP_PAD;
    g.y = top - GROUP_PAD - head;
    g.w = Math.max(...inside.map((m) => m.x + m.w)) - left + 2 * GROUP_PAD;
    g.h = Math.max(...inside.map((m) => m.y + m.h)) - top + 2 * GROUP_PAD + head;
  }
}
