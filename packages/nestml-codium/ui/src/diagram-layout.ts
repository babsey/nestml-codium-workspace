// Where the diagram's boxes go. Columns left to right: the input ports, the equations (one column per step of the chain:
// an inline before the ODE that uses it), the update steps, the emit_spike() boxes, the output. Inside a column the boxes
// are put where their neighbours are: ordered, and moved up or down towards the middle of the boxes they are joined to
// (as little overlap-free movement as possible), so arrows are short and cross little. The update steps keep their order:
// it is the order of the code. The state and the parameters sit in a row under the columns. Pure arithmetic: the view
// only draws what this returns.

import type { DEdge, DNode, Diagram } from "./diagram-model";
import { DrawnEdge, LOOP_GAP, LOOP_STEP, Placed, routeEdges } from "./diagram-routes";

export type { DrawnEdge, Placed } from "./diagram-routes";
export const NODE_W = 208;
export const GAP_X = 60;
export const GAP_Y = 36;
export const MARGIN = 24;
const ROW_GAP = 72; // between the columns and the row of state and parameters
const TITLE_H = 24;
const LINE_H = 16;
const PAD = 14;
export const VAR_W = 116; // a variable of the state or the parameters, drawn alone (split mode)
const VAR_GAP = 12;
const VAR_ROW_GAP = 16;

export interface Layout {
  width: number;
  height: number;
  nodes: Placed[];
  edges: DrawnEdge[];
  manual: Set<string>; // the boxes the user put somewhere
}

export const heightOf = (n: DNode): number => PAD + TITLE_H + n.desc.length * LINE_H + PAD / 2;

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

/**
 * The tops of boxes stacked in the given order, each at least *gap* under the one before, as near as they can be to their
 * *desired* tops (least squares). Pool-adjacent-violators on the desired tops minus what the boxes above take.
 */
export function stackNear(desired: readonly number[], heights: readonly number[], gap: number): number[] {
  const offset: number[] = [];
  let taken = 0;
  heights.forEach((h) => {
    offset.push(taken);
    taken += h + gap;
  });
  const blocks: { sum: number; count: number }[] = [];
  desired.forEach((d, i) => {
    blocks.push({ sum: d - offset[i], count: 1 });
    while (blocks.length > 1) {
      const b = blocks[blocks.length - 1];
      const a = blocks[blocks.length - 2];
      if (a.sum / a.count <= b.sum / b.count) break;
      blocks.splice(-2, 2, { sum: a.sum + b.sum, count: a.count + b.count });
    }
  });
  const tops: number[] = [];
  for (const b of blocks) for (let k = 0; k < b.count; k++) tops.push(b.sum / b.count);
  return tops.map((t, i) => t + offset[i]);
}

/** Order and vertical places for the boxes of the columns (id -> top). *fixed* columns keep their order. */
function arrange(d: Diagram, columns: Map<number, DNode[]>, fixed: ReadonlySet<number>): Map<string, number> {
  const colOf = new Map<string, number>();
  for (const [col, nodes] of columns) for (const n of nodes) colOf.set(n.id, col);
  const neighbours = new Map<string, string[]>();
  for (const e of d.edges) {
    const a = colOf.get(e.from);
    const b = colOf.get(e.to);
    if (a === undefined || b === undefined || a === b) continue;
    neighbours.set(e.from, [...(neighbours.get(e.from) ?? []), e.to]);
    neighbours.set(e.to, [...(neighbours.get(e.to) ?? []), e.from]);
  }
  const height = (n: DNode) => heightOf(n);
  const top = new Map<string, number>();
  const stackHeight = (nodes: DNode[]) =>
    nodes.reduce((sum, n) => sum + height(n), 0) + GAP_Y * Math.max(0, nodes.length - 1);
  const tallest = Math.max(0, ...[...columns.values()].map(stackHeight));
  for (const nodes of columns.values()) {
    let y = (tallest - stackHeight(nodes)) / 2;
    for (const n of nodes) {
      top.set(n.id, y);
      y += height(n) + GAP_Y;
    }
  }
  const centre = (id: string, nodes: Map<string, DNode>) => top.get(id)! + height(nodes.get(id)!) / 2;
  const byId = new Map(d.nodes.map((n) => [n.id, n]));
  const cols = [...columns.keys()].sort((a, b) => a - b);
  for (const pass of ["left", "right", "left", "right", "all"] as const) {
    for (const col of pass === "right" ? [...cols].reverse() : cols) {
      let nodes = columns.get(col)!;
      const wanted = (n: DNode): number => {
        const all = neighbours.get(n.id) ?? [];
        const side =
          pass === "all" ? all : all.filter((id) => (pass === "left" ? colOf.get(id)! < col : colOf.get(id)! > col));
        const use = side.length ? side : all;
        return use.length
          ? use.reduce((s, id) => s + centre(id, byId), 0) / use.length - height(n) / 2
          : top.get(n.id)!;
      };
      const desired = new Map(nodes.map((n) => [n.id, wanted(n)]));
      if (!fixed.has(col)) nodes = [...nodes].sort((a, b) => desired.get(a.id)! - desired.get(b.id)!); // stable
      columns.set(col, nodes);
      const tops = stackNear(
        nodes.map((n) => desired.get(n.id)!),
        nodes.map(height),
        GAP_Y,
      );
      nodes.forEach((n, i) => top.set(n.id, tops[i]));
    }
  }
  const least = Math.min(0, ...top.values());
  for (const [id, y] of top) top.set(id, y - least + MARGIN); // nothing above the margin
  return top;
}

export function layoutDiagram(d: Diagram, manual: ReadonlyMap<string, { x: number; y: number }> = new Map()): Layout {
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

  const tops = arrange(d, columns, new Set([updateCol])); // the update steps stay in the order of the code
  const placed: Placed[] = [];
  const colX = (col: number) => MARGIN + col * (NODE_W + GAP_X);
  for (const [col, nodes] of columns) {
    for (const node of nodes)
      placed.push({ node, x: colX(col), y: tops.get(node.id)!, w: NODE_W, h: heightOf(node), col, bottom: false });
  }
  const mainBottom = Math.max(MARGIN, ...placed.map((p) => p.y + p.h));
  const bottomY = mainBottom + (placed.length ? ROW_GAP : 0);
  for (const [kind, col] of [
    ["state", stateCol],
    ["params", paramsCol],
  ] as const) {
    for (const node of of(kind).filter((n) => !n.small))
      placed.push({ node, x: colX(col), y: bottomY, w: NODE_W, h: heightOf(node), col, bottom: true });
  }
  placeVariables(d, placed, bottomY, colX);

  const moved = new Set<string>();
  for (const p of placed) {
    const at = manual.get(p.node.id);
    if (at) {
      p.x = at.x;
      p.y = at.y;
      moved.add(p.node.id);
    }
  }
  return { ...measure(placed, d.edges, moved), nodes: placed, manual: moved };
}

/** The arrows and the size of the drawing for these places of the boxes. */
export function measure(
  placed: readonly Placed[],
  edges: readonly DEdge[],
  manual: ReadonlySet<string>,
): Pick<Layout, "width" | "height" | "edges"> {
  const routed = routeEdges(placed, edges, manual);
  const right = Math.max(MARGIN, ...placed.map((p) => p.x + p.w));
  const bottom =
    Math.max(MARGIN, ...placed.map((p) => p.y + p.h)) + (routed.loops ? LOOP_GAP + routed.loops * LOOP_STEP : 0);
  return { width: right + MARGIN, height: bottom + MARGIN, edges: routed.edges };
}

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
      placed.push({
        node,
        x: colX(col) + (i % perRow) * (VAR_W + VAR_GAP),
        y: top + Math.floor(i / perRow) * (h + VAR_ROW_GAP),
        w: VAR_W,
        h,
        col,
        bottom: true,
      });
    });
  }
}
