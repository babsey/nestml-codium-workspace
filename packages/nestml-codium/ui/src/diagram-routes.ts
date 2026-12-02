// How the arrows run between the boxes: a curve from the right side of the box (or the row of a block) it comes from to
// the left side of the box (or the row) it goes to, so that what a box reads comes in on the left and what it defines
// goes out on the right. The same rule with a block and with a box of its own, and after a box was moved by hand.

import { rowCentre } from "./diagram-geometry";
import type { DEdge, DNode } from "./diagram-model";

export interface Placed {
  node: DNode;
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Path = { d: string; label: { x: number; y: number } };

export interface DrawnEdge extends Path {
  edge: DEdge;
}

const mid = (p0: number, p1: number, p2: number, p3: number): number => (p0 + 3 * p1 + 3 * p2 + p3) / 8; // cubic at t = 1/2

interface Port {
  x: number;
  y: number;
  nx: number; // the way out of the box: (±1, 0) through a side, (0, ±1) through the top or the bottom
  ny: number;
}

/**
 * Where an arrow leaves or enters *box*. An arrow ENTERS by the left side (what the box reads: a right-hand side) and LEAVES
 * by the right side (what it defines: a left-hand side). At a row of a block (*rowY* is the height of the line) it is at
 * that height, otherwise at the middle of the side. A box that is a single line of code (Split on) follows the direction of
 * the flow instead: top-down, an arrow enters by the top and leaves by the bottom.
 */
function port(box: Placed, rowY: number | undefined, leaves: boolean, vertical: boolean): Port {
  if (vertical && rowY === undefined && box.node.code !== undefined) {
    return { x: box.x + box.w / 2, y: leaves ? box.y + box.h : box.y, nx: 0, ny: leaves ? 1 : -1 };
  }
  return { x: leaves ? box.x + box.w : box.x, y: rowY ?? box.y + box.h / 2, nx: leaves ? 1 : -1, ny: 0 };
}

/** The path between box *a* and box *b*, at the rows (heights) *ay* and *by* when an end is a line of a block. */
export function route(a: Placed, b: Placed, ay?: number, by?: number, vertical = false): Path {
  const from = port(a, ay, true, vertical);
  const to = port(b, by, false, vertical);
  if (from.nx === 0 && to.nx === 0 && Math.abs(from.x - to.x) < 2) {
    return { d: `M ${from.x} ${from.y} L ${to.x} ${to.y}`, label: { x: from.x + 4, y: (from.y + to.y) / 2 } };
  }
  const pull = Math.max(24, Math.hypot(to.x - from.x, to.y - from.y) / 2.5);
  const c1 = { x: from.x + from.nx * pull, y: from.y + from.ny * pull };
  const c2 = { x: to.x + to.nx * pull, y: to.y + to.ny * pull };
  return {
    d: `M ${from.x} ${from.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${to.x} ${to.y}`,
    label: { x: mid(from.x, c1.x, c2.x, to.x), y: mid(from.y, c1.y, c2.y, to.y) },
  };
}

/** Where an id is: a box, or a row of a block (then the height of its line). */
function locate(nodes: readonly Placed[]): Map<string, { p: Placed; rowY?: number }> {
  const where = new Map<string, { p: Placed; rowY?: number }>();
  for (const p of nodes) {
    where.set(p.node.id, { p });
    (p.node.rows ?? []).forEach((row, k) => where.set(row.id, { p, rowY: p.y + rowCentre(p.node, k) }));
  }
  return where;
}

/**
 * The arrows for the boxes as they are now, in the order of *edges*. An arrow whose end is not there is left out, and so is
 * one between two lines of the same block (the rows already say the order). Every arrow follows the port rule of `port`
 * (in by the left side, out by the right side), so the paths the layout engine found are not used.
 */
export function routeEdges(nodes: readonly Placed[], edges: readonly DEdge[], vertical = false): DrawnEdge[] {
  const where = locate(nodes);
  const out: DrawnEdge[] = [];
  for (const edge of edges) {
    const a = where.get(edge.from);
    const b = where.get(edge.to);
    if (!a || !b || a.p === b.p) continue;
    out.push({ edge, ...route(a.p, b.p, a.rowY, b.rowY, vertical) });
  }
  return out;
}
