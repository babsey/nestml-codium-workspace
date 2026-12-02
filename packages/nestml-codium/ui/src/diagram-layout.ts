// Where the diagram's boxes go and how the arrows run. The flow (inputs -> kernels, equations -> the update block and the
// handlers -> output) is laid out by dagre, the layered layout engine Mermaid's flowcharts use: it ranks the boxes along the
// data flow, orders each rank to cross as few arrows as it can, and routes the arrows between them around the boxes in
// between. The update block is one box; an arrow to a line of it ends on the side of the box, at that line. The inputs come
// first and the outputs last (two invisible boxes at the ends see to it). The state and the parameters are not part of that
// order: each is put in the free spot nearest to the boxes that use it, beside one of them. The drawing runs top-down or
// left-right. Pure arithmetic: the view only draws what this returns.

import dagre from "@dagrejs/dagre";
import { BLOCK_PAD, BLOCK_W, CODE_CHAR_W, CODE_MAX_CHARS, CODE_PAD, ROW_H, blockHeight } from "./diagram-geometry";
import { type DEdge, type DNode, type Diagram, owners } from "./diagram-model";
import { layoutColumns } from "./diagram-columns";
import { DrawnEdge, Placed, routeEdges } from "./diagram-routes";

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
const CONSTRAINT_WEIGHT = 5; // the equations come before the update block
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
  direction: Direction; // the way the flow runs: boxes of one line of code take their ports from it
}

const START = "\u0000start"; // the invisible boxes at the two ends
const END = "\u0000end";

export const heightOf = (n: DNode): number =>
  n.rows
    ? blockHeight(n)
    : n.code !== undefined
      ? ROW_H + 2 * BLOCK_PAD
      : PAD + TITLE_H + n.desc.length * LINE_H + PAD / 2;
/** A box with code in it is as wide as the line, at the width of a character of the code font. */
export const codeWidth = (text: string): number =>
  Math.max(VAR_W, Math.ceil(Math.min(text.length, CODE_MAX_CHARS) * CODE_CHAR_W) + 2 * CODE_PAD);
export const widthOf = (n: DNode): number =>
  n.rows ? BLOCK_W : n.code !== undefined ? codeWidth(n.code) : n.small ? VAR_W : NODE_W;

/** The state and the parameters (and one variable of them): they take no place in the flow. */
export const isFree = (n: DNode | undefined): boolean => n?.kind === "state" || n?.kind === "params";

/**
 * The rule of the picture: the inputs come first (left, or top) and the outputs last. Two invisible boxes do it: a start
 * with a heavy tie to each input, an end with a heavy tie from each output. A box of the flow that nothing leads into (a
 * kernel, the first step) gets a light tie from the start, and one that leads nowhere a light tie to the end, so nothing
 * of the flow comes before the inputs or after the outputs. Only the sources and the sinks are tied: a tie to every box would
 * make long edges, and every long edge makes room for itself in each rank it crosses.
 */
function anchorEnds(g: InstanceType<typeof dagre.graphlib.Graph>, d: Diagram, owner: Map<string, string>): void {
  const flow = d.nodes.filter((n) => !isFree(n));
  const inFlow = new Set(flow.map((n) => n.id));
  const links = [...d.edges, ...d.constraints]
    .map((e) => ({ from: owner.get(e.from) ?? e.from, to: owner.get(e.to) ?? e.to }))
    .filter((e) => inFlow.has(e.from) && inFlow.has(e.to) && e.from !== e.to);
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
  const direction = options.direction ?? "TB";
  if (d.columns) return finish(d, layoutColumns(d), manual, "LR"); // the columns run left to right
  const g = new dagre.graphlib.Graph({ multigraph: true });
  g.setGraph({
    rankdir: options.direction ?? "TB",
    nodesep: NODE_SEP,
    ranksep: RANK_SEP,
    marginx: MARGIN,
    marginy: MARGIN,
  });
  // The state and the parameters are not in the layered layout: they take no place in the order of the flow. They are put
  // next to what uses them afterwards (`placeFree`).
  const laid = d.nodes.filter((n) => !isFree(n));
  const inGraph = new Set(laid.map((n) => n.id));
  const owner = owners(d); // a line of a block is in the box of the block
  for (const n of laid) g.setNode(n.id, { width: widthOf(n), height: heightOf(n) });
  d.edges.forEach((e, i) => {
    const from = owner.get(e.from) ?? e.from;
    const to = owner.get(e.to) ?? e.to;
    if (!inGraph.has(from) || !inGraph.has(to) || from === to) return;
    g.setEdge(
      from,
      to,
      {
        weight: FLOW_WEIGHT,
        ...(e.label ? { width: Math.ceil(e.label.length * CHAR_W) + 10, height: LABEL_H, labelpos: "c" as const } : {}),
      },
      `e${i}`,
    );
  });
  d.constraints.forEach((c, i) => {
    const from = owner.get(c.from) ?? c.from;
    const to = owner.get(c.to) ?? c.to;
    if (inGraph.has(from) && inGraph.has(to) && from !== to)
      g.setEdge(from, to, { weight: CONSTRAINT_WEIGHT, minlen: 1 }, `c${i}`);
  });
  anchorEnds(g, d, owner);
  dagre.layout(g);

  const placed: Placed[] = laid.map((n) => {
    const at = g.node(n.id);
    return { node: n, x: at.x - at.width / 2, y: at.y - at.height / 2, w: at.width, h: at.height };
  });
  placeFree(d, placed, d.nodes.filter(isFree), owner, direction);
  return finish(d, placed, manual, direction);
}

/** The boxes where the user put them, and the arrows and the size of the drawing for that. */
function finish(
  d: Diagram,
  placed: Placed[],
  manual: ReadonlyMap<string, { x: number; y: number }>,
  direction: Direction,
): Layout {
  const moved = new Set<string>();
  for (const p of placed) {
    const at = manual.get(p.node.id);
    if (at) {
      p.x = at.x;
      p.y = at.y;
      moved.add(p.node.id);
    }
  }
  const layout: Layout = {
    width: 0,
    height: 0,
    originX: 0,
    originY: 0,
    nodes: placed,
    edges: [],
    manual: moved,
    direction,
  };
  return measure(layout, d.edges);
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
 * What is in the way: every box already placed.
 */
function placeFree(
  d: Diagram,
  placed: Placed[],
  free: DNode[],
  owner: Map<string, string>,
  direction: Direction,
): void {
  const byId = new Map(placed.map((p) => [p.node.id, p]));
  const joined = (node: DNode): Placed[] =>
    d.edges
      .flatMap((e) => {
        const [from, to] = [owner.get(e.from) ?? e.from, owner.get(e.to) ?? e.to];
        return from === node.id ? [e.to] : to === node.id ? [e.from] : [];
      })
      .map((other) => byId.get(owner.get(other) ?? other))
      .filter((p): p is Placed => p !== undefined && !isFree(p.node));
  const wanted = free.map((node) => {
    const users = joined(node);
    const w = widthOf(node);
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
    // a parameter (Split on) goes before the box that needs it, the way the arrow comes in: ABOVE it when the flow runs
    // top-down (in by the top), LEFT of it when it runs left to right (in by the left side)
    const before = node.kind === "params" && anchor !== undefined ? direction : undefined;
    const x = before === "LR" ? anchor!.x - FREE_GAP - w : cx - w / 2;
    const y = before === "TB" ? anchor!.y - FREE_GAP - h : cy - h / 2;
    return { node, w, h, x, y, before };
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
    const spot = SPOTS.find(
      (s) =>
        (item.before !== "LR" || s.dx <= 0) && // further left, never closer to the box
        (item.before !== "TB" || s.dy <= 0) && // further up, never closer to the box
        !hits(item.x + s.dx, item.y + s.dy, item.w, item.h),
    ) ?? {
      dx: 0,
      dy: 0,
    };
    placed.push({ node: item.node, x: item.x + spot.dx, y: item.y + spot.dy, w: item.w, h: item.h });
  }
}

/** The arrows and the size of the drawing for the places the boxes are in now. */
export function measure(layout: Layout, edges: readonly DEdge[]): Layout {
  layout.edges = routeEdges(layout.nodes, edges, layout.direction === "TB");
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
