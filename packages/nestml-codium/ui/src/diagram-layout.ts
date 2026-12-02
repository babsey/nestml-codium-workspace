// Where the diagram's boxes go and how the arrows run. Columns left to right: the input ports, the equations (one
// column per step of the chain: an inline before the ODE that uses it), the update steps, the output. The state and the
// parameters sit in a row under them. Pure arithmetic: the view only draws what this returns.

import type { DEdge, DNode, Diagram } from "./diagram-model";

export const NODE_W = 208;
export const GAP_X = 60;
export const GAP_Y = 36;
export const MARGIN = 24;
const LOOP_GAP = 28; // under the row of state and parameters, where the arrows back into them run
const LOOP_STEP = 14;
const ROW_GAP = 72; // between the columns and the row of state and parameters
const TITLE_H = 24;
const LINE_H = 16;
const PAD = 14;
export const VAR_W = 116; // a variable of the state or the parameters, drawn alone (split mode)
const VAR_GAP = 12;

export interface Placed {
  node: DNode;
  x: number;
  y: number;
  w: number;
  h: number;
  col: number;
  bottom: boolean; // in the row of state and parameters
}

export interface DrawnEdge {
  edge: DEdge;
  d: string; // the path
  label: { x: number; y: number };
}

export interface Layout {
  width: number;
  height: number;
  nodes: Placed[];
  edges: DrawnEdge[];
}

const heightOf = (n: DNode): number => PAD + TITLE_H + n.desc.length * LINE_H + (n.desc.length ? 0 : 0) + PAD / 2;

/** The column of each equation: one after the latest equation it reads. */
function equationDepths(d: Diagram): Map<string, number> {
  const eq = new Set(d.nodes.filter((n) => n.kind === "eq").map((n) => n.id));
  const reads = new Map<string, string[]>();
  for (const e of d.edges) if (eq.has(e.from) && eq.has(e.to)) reads.set(e.to, [...(reads.get(e.to) ?? []), e.from]);
  const depth = new Map<string, number>();
  const visit = (id: string, path: Set<string>): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    if (path.has(id)) return 0; // an equation that reads itself, or a loop: no new column
    path.add(id);
    const value = Math.max(-1, ...(reads.get(id) ?? []).map((from) => visit(from, path))) + 1;
    path.delete(id);
    depth.set(id, value);
    return value;
  };
  for (const id of eq) visit(id, new Set());
  return depth;
}

export function layoutDiagram(d: Diagram): Layout {
  const of = (kind: DNode["kind"]) => d.nodes.filter((n) => n.kind === kind);
  const inputs = of("input");
  const equations = of("eq");
  const updates = of("update");
  const emits = of("emit");
  const depths = equationDepths(d);
  const first = inputs.length ? 1 : 0;
  const eqCols = equations.map((n) => first + (depths.get(n.id) ?? 0));
  const lastEq = eqCols.length ? Math.max(...eqCols) : first - 1;
  const updateCol = lastEq + 1;
  const emitCol = updateCol + 1;
  const outputCol = (emits.length ? emitCol : updates.length ? updateCol : lastEq) + 1;
  const stateCol = eqCols.length ? Math.min(...eqCols) : updateCol;
  const paramsCol = eqCols.length && lastEq > stateCol ? lastEq : stateCol + 1;

  const columns = new Map<number, DNode[]>();
  const put = (col: number, n: DNode) => columns.set(col, [...(columns.get(col) ?? []), n]);
  inputs.forEach((n) => put(0, n));
  equations.forEach((n, i) => put(eqCols[i], n));
  updates.forEach((n) => put(updateCol, n));
  emits.forEach((n) => put(emitCol, n));
  of("output").forEach((n) => put(outputCol, n));

  const stackHeight = (nodes: DNode[]) =>
    nodes.reduce((sum, n) => sum + heightOf(n), 0) + GAP_Y * Math.max(0, nodes.length - 1);
  const mainHeight = Math.max(0, ...[...columns.values()].map(stackHeight));
  const placed: Placed[] = [];
  const colX = (col: number) => MARGIN + col * (NODE_W + GAP_X);
  for (const [col, nodes] of columns) {
    let y = MARGIN + (mainHeight - stackHeight(nodes)) / 2;
    for (const node of nodes) {
      const h = heightOf(node);
      placed.push({ node, x: colX(col), y, w: NODE_W, h, col, bottom: false });
      y += h + GAP_Y;
    }
  }
  const bottomY = MARGIN + mainHeight + (mainHeight ? ROW_GAP : 0);
  for (const [kind, col] of [
    ["state", stateCol],
    ["params", paramsCol],
  ] as const) {
    for (const node of of(kind).filter((n) => !n.small))
      placed.push({ node, x: colX(col), y: bottomY, w: NODE_W, h: heightOf(node), col, bottom: true });
  }
  placeVariables(d, placed, bottomY, colX);

  const byId = new Map(placed.map((p) => [p.node.id, p]));
  const rowBottom = Math.max(0, ...placed.filter((p) => p.bottom).map((p) => p.y + p.h));
  const loops = new Map<string, number>(); // how many arrows already loop back into a box: they arrive side by side
  const slots = new Map<string, number>();
  for (const e of d.edges) {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    if (a && b && isLoop(a, b)) slots.set(e.to, (slots.get(e.to) ?? 0) + 1);
  }
  const edges: DrawnEdge[] = [];
  let loopCount = 0;
  const fan = fanOut(d.edges, byId);
  for (const edge of d.edges) {
    const a = byId.get(edge.from);
    const b = byId.get(edge.to);
    if (!a || !b) continue;
    if (a.node.small || b.node.small)
      edges.push({ edge, ...routeVariable(a, b, fan.get(edge) ?? { a: 0, b: 0, na: 1, nb: 1 }) });
    else if (isLoop(a, b)) {
      const slot = loops.get(edge.to) ?? 0;
      loops.set(edge.to, slot + 1);
      edges.push({
        edge,
        ...loop(a, b, rowBottom + LOOP_GAP + loopCount * LOOP_STEP, slot, slots.get(edge.to) ?? 1, loopCount),
      });
      loopCount += 1;
    } else edges.push({ edge, ...route(a, b) });
  }
  const right = Math.max(MARGIN, ...placed.map((p) => p.x + p.w));
  const bottom = Math.max(MARGIN, ...placed.map((p) => p.y + p.h)) + (loopCount ? LOOP_GAP + loopCount * LOOP_STEP : 0);
  return { width: right + MARGIN, height: bottom + MARGIN, nodes: placed, edges };
}

const mid = (p0: number, p1: number, p2: number, p3: number): number => (p0 + 3 * p1 + 3 * p2 + p3) / 8; // cubic at t = 1/2

/** An arrow into the state or the parameters from a later column: it runs under the bottom row, not through the boxes. */
function isLoop(a: Placed, b: Placed): boolean {
  return b.bottom && !a.bottom && a.col > b.col;
}

function loop(
  a: Placed,
  b: Placed,
  y: number,
  slot: number,
  slots: number,
  lane: number,
): { d: string; label: { x: number; y: number } } {
  // out of the right side (at three quarters of its height: another arrow may leave at the middle), down the gutter
  // beside the column, along under the bottom row, and up into the bottom of *b*
  const sx = a.x + a.w;
  const sy = a.y + a.h * 0.75;
  const gx = sx + 14 + lane * 8;
  const ex = b.x + b.w * ((slot + 1) / (slots + 1));
  const ey = b.y + b.h;
  const r = 10;
  const d = `M ${sx} ${sy} L ${gx - r} ${sy} Q ${gx} ${sy} ${gx} ${sy + r} L ${gx} ${y - r} Q ${gx} ${y} ${gx - r} ${y} L ${ex + r} ${y} Q ${ex} ${y} ${ex} ${y - r} L ${ex} ${ey}`;
  return { d, label: { x: (gx + ex) / 2, y: y - 8 } };
}

/** The path from box *a* to box *b* and where its label sits: straight in a column, else a curve between the sides. */
export function route(a: Placed, b: Placed): { d: string; label: { x: number; y: number } } {
  if (a.col === b.col) {
    const down = b.y + b.h / 2 >= a.y + a.h / 2;
    const sx = a.x + a.w / 2;
    const sy = down ? a.y + a.h : a.y;
    const ey = down ? b.y : b.y + b.h;
    return { d: `M ${sx} ${sy} L ${sx} ${ey}`, label: { x: sx + 4, y: (sy + ey) / 2 } };
  }
  const forward = a.col < b.col;
  const sx = forward ? a.x + a.w : a.x;
  const ex = forward ? b.x : b.x + b.w;
  const sy = a.y + a.h / 2;
  const ey = b.y + b.h / 2;
  const pull = Math.max(24, Math.abs(ex - sx) / 2) * (ex >= sx ? 1 : -1);
  return {
    d: `M ${sx} ${sy} C ${sx + pull} ${sy}, ${ex - pull} ${ey}, ${ex} ${ey}`,
    label: { x: mid(sx, sx + pull, ex - pull, ex), y: mid(sy, sy, ey, ey) },
  };
}

// -- the state and the parameters, one small box per variable (split mode) ----------------------------
const VAR_ROW_GAP = 16;

/**
 * The small boxes go under the column of the first box that uses them (or writes them), two to a row, the state
 * variables before the parameters: most arrows are then short and vertical. A variable nothing uses goes under the first column.
 */
function placeVariables(d: Diagram, placed: Placed[], top: number, colX: (col: number) => number): void {
  const colOf = new Map(placed.filter((p) => !p.node.small).map((p) => [p.node.id, p.col]));
  const home = (id: string): number => {
    const cols = d.edges
      .flatMap((e) => (e.from === id ? [colOf.get(e.to)] : e.to === id ? [colOf.get(e.from)] : []))
      .filter((c): c is number => c !== undefined);
    return cols.length ? Math.min(...cols) : 0;
  };
  const perRow = Math.max(1, Math.floor((NODE_W + GAP_X - 24 + VAR_GAP) / (VAR_W + VAR_GAP))); // what fits under one column
  const groups = new Map<number, DNode[]>();
  for (const kind of ["state", "params"] as const) {
    for (const node of d.nodes.filter((n) => n.small && n.kind === kind)) {
      const col = home(node.id);
      groups.set(col, [...(groups.get(col) ?? []), node]);
    }
  }
  for (const [col, nodes] of groups) {
    nodes.forEach((node, i) => {
      const h = heightOf(node);
      const row = Math.floor(i / perRow);
      placed.push({
        node,
        x: colX(col) + (i % perRow) * (VAR_W + VAR_GAP),
        y: top + row * (h + VAR_ROW_GAP),
        w: VAR_W,
        h,
        col,
        bottom: true,
      });
    });
  }
}

interface Slot {
  a: number; // which of the arrows leaving or entering the end at *a* this one is
  b: number;
  na: number; // how many there are at that end
  nb: number;
}

/** Arrows that meet at one side of a box are spread along it, so they do not run on top of each other. */
function fanOut(edges: DEdge[], byId: Map<string, Placed>): Map<DEdge, Slot> {
  const sides = new Map<string, DEdge[]>();
  const side = (e: DEdge, end: "a" | "b"): string | null => {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    if (!a || !b || !(a.node.small || b.node.small)) return null;
    const below = a.y > b.y; // the arrow runs upwards: it leaves the top of *a* and enters the bottom of *b*
    return end === "a" ? `${e.from}:${below ? "top" : "bottom"}` : `${e.to}:${below ? "bottom" : "top"}`;
  };
  for (const e of edges) {
    for (const end of ["a", "b"] as const) {
      const key = side(e, end);
      if (key) sides.set(key, [...(sides.get(key) ?? []), e]);
    }
  }
  const slots = new Map<DEdge, Slot>();
  for (const e of edges) {
    const ka = side(e, "a");
    const kb = side(e, "b");
    if (!ka || !kb) continue;
    slots.set(e, {
      a: sides.get(ka)!.indexOf(e),
      b: sides.get(kb)!.indexOf(e),
      na: sides.get(ka)!.length,
      nb: sides.get(kb)!.length,
    });
  }
  return slots;
}

const spread = (box: Placed, index: number, count: number): number => {
  const room = box.w - 24;
  return box.x + box.w / 2 + (count > 1 ? (index / (count - 1) - 0.5) * Math.min(room, 18 * (count - 1)) : 0);
};

/** A path from or to a small variable box: vertical, from the top of the lower box to the bottom of the upper one. */
function routeVariable(a: Placed, b: Placed, slot: Slot): { d: string; label: { x: number; y: number } } {
  const up = a.y > b.y;
  const sx = spread(a, slot.a, slot.na);
  const ex = spread(b, slot.b, slot.nb);
  const sy = up ? a.y : a.y + a.h;
  const ey = up ? b.y + b.h : b.y;
  const pull = Math.max(30, Math.abs(ey - sy) / 2) * (up ? -1 : 1);
  return {
    d: `M ${sx} ${sy} C ${sx} ${sy + pull}, ${ex} ${ey - pull}, ${ex} ${ey}`,
    label: { x: mid(sx, sx, ex, ex), y: mid(sy, sy + pull, ey - pull, ey) },
  };
}
