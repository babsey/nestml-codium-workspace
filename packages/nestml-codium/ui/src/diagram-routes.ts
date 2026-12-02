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

/** The face of a box an arrow uses: a side (left to enter, right to leave, at the row of a block) or the top or the bottom. */
export type Face = "side" | "left" | "right" | "top" | "bottom";

/**
 * Where an arrow leaves or enters *box*. An arrow ENTERS by the left side (what the box reads: a right-hand side) and LEAVES
 * by the right side (what it defines: a left-hand side). At a row of a block (*rowY* is the height of the line) it is at
 * that height, otherwise at the middle of the side. A box that is a single line of code (Split on) follows the direction of
 * the flow instead: top-down, an arrow enters by the top and leaves by the bottom. *face* forces the top or the bottom.
 */
function port(box: Placed, rowY: number | undefined, leaves: boolean, vertical: boolean, face?: Face): Port {
  const code = rowY === undefined && box.node.code !== undefined;
  const top = face === "top" || (face === undefined && vertical && code && !leaves);
  const bottom = face === "bottom" || (face === undefined && vertical && code && leaves);
  if (top || bottom) {
    return { x: box.x + box.w / 2, y: top ? box.y : box.y + box.h, nx: 0, ny: top ? -1 : 1 };
  }
  if (face === "left" || face === "right") {
    const right = face === "right";
    return { x: right ? box.x + box.w : box.x, y: rowY ?? box.y + box.h / 2, nx: right ? 1 : -1, ny: 0 };
  }
  return { x: leaves ? box.x + box.w : box.x, y: rowY ?? box.y + box.h / 2, nx: leaves ? 1 : -1, ny: 0 };
}

/** The path between box *a* and box *b*, at the rows (heights) *ay* and *by* when an end is a line of a block. */
export function route(
  a: Placed,
  b: Placed,
  ay?: number,
  by?: number,
  vertical = false,
  faces: [Face?, Face?] = [],
): Path {
  const from = port(a, ay, true, vertical, faces[0]);
  const to = port(b, by, false, vertical, faces[1]);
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

const hangs = (p: Placed): boolean => p.node.kind === "state" && p.node.code !== undefined;
/** A parameter (Split on) is bound to no port rule: it is put where the route to the box that needs it is shortest. */
const loose = (p: Placed): boolean => p.node.kind === "params" && p.node.code !== undefined;

/**
 * The face of *box* that looks at *other*: the top or the bottom when they overlap in x, else the side that faces it (at
 * the height of the line for a row of a block).
 */
function facing(box: Placed, rowY: number | undefined, other: Placed): Face {
  const [cx, ox] = [box.x + box.w / 2, other.x + other.w / 2];
  if (rowY === undefined && Math.min(box.x + box.w, other.x + other.w) - Math.max(box.x, other.x) > 24) {
    return other.y + other.h / 2 >= box.y + box.h / 2 ? "bottom" : "top";
  }
  return ox >= cx ? "right" : "left";
}

/**
 * Left to right, a variable of the state or the parameters (a box of one line of code) is attached to the box above or below
 * it: its arrow leaves or enters by the top or the bottom of both (a line of a block keeps its side).
 */
function attached(a: { p: Placed; rowY?: number }, b: { p: Placed; rowY?: number }, vertical: boolean): [Face?, Face?] {
  if (loose(a.p) || loose(b.p)) {
    if (!vertical) {
      // left to right: attached to the left port of the box if it is to the left of it, else to its top or bottom port
      const [param, other] = loose(a.p) ? [a, b] : [b, a];
      const sideways = param.p.x + param.p.w <= other.p.x;
      const faces: [Face, Face] = sideways
        ? ["right", other.rowY !== undefined ? "left" : "side"]
        : (() => {
            const above = param.p.y + param.p.h / 2 < other.p.y + other.p.h / 2;
            return [above ? "bottom" : "top", other.rowY !== undefined ? "left" : above ? "top" : "bottom"];
          })();
      return loose(a.p) ? faces : [faces[1], faces[0]];
    }
    return [facing(a.p, a.rowY, b.p), facing(b.p, b.rowY, a.p)];
  }
  if (vertical || hangs(a.p) === hangs(b.p)) return [];
  const [free, other] = hangs(a.p) ? [a, b] : [b, a];
  const above = free.p.y + free.p.h / 2 < other.p.y + other.p.h / 2;
  const faces: [Face, Face] = [above ? "bottom" : "top", other.rowY !== undefined ? "side" : above ? "top" : "bottom"];
  return hangs(a.p) ? faces : [faces[1], faces[0]];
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
    out.push({ edge, ...route(a.p, b.p, a.rowY, b.rowY, vertical, attached(a, b, vertical)) });
  }
  return out;
}
