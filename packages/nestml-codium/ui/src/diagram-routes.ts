// How the arrows of the diagram run between the placed boxes. It looks at where the boxes are, not at which column
// they were put in, so it also works for a box the user moved: between boxes side by side the arrow is a curve from the
// right side of one to the left side of the other, between boxes above each other it runs vertically. Arrows back into
// the state or the parameters from a box further right run under the bottom row (unless a box was moved by hand).

import type { DEdge, DNode } from "./diagram-model";

export const LOOP_GAP = 28; // under the row of state and parameters, where the arrows back into them run
export const LOOP_STEP = 14;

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

type Path = { d: string; label: { x: number; y: number } };

const mid = (p0: number, p1: number, p2: number, p3: number): number => (p0 + 3 * p1 + 3 * p2 + p3) / 8; // cubic at t = 1/2

/** All the arrows, in the order of *edges* (an arrow whose box is not there is left out), and how many run under the bottom row. */
export function routeEdges(
  nodes: readonly Placed[],
  edges: readonly DEdge[],
  manual: ReadonlySet<string> = new Set(),
): { edges: DrawnEdge[]; loops: number } {
  const byId = new Map(nodes.map((p) => [p.node.id, p]));
  const rowBottom = Math.max(0, ...nodes.filter((p) => p.bottom).map((p) => p.y + p.h));
  const loopsInto = new Map<string, number>(); // how many arrows loop back into a box: they arrive side by side
  const arrived = new Map<string, number>();
  const looping = (a: Placed, b: Placed) => isLoop(a, b, manual);
  for (const e of edges) {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    if (a && b && looping(a, b)) loopsInto.set(e.to, (loopsInto.get(e.to) ?? 0) + 1);
  }
  const fan = fanOut(edges, byId);
  const drawn: DrawnEdge[] = [];
  let loops = 0;
  for (const edge of edges) {
    const a = byId.get(edge.from);
    const b = byId.get(edge.to);
    if (!a || !b) continue;
    if (a.node.small || b.node.small) {
      drawn.push({ edge, ...routeVariable(a, b, fan.get(edge) ?? { a: 0, b: 0, na: 1, nb: 1 }) });
    } else if (looping(a, b)) {
      const slot = arrived.get(edge.to) ?? 0;
      arrived.set(edge.to, slot + 1);
      drawn.push({
        edge,
        ...loop(a, b, rowBottom + LOOP_GAP + loops * LOOP_STEP, slot, loopsInto.get(edge.to) ?? 1, loops),
      });
      loops += 1;
    } else drawn.push({ edge, ...route(a, b) });
  }
  return { edges: drawn, loops };
}

/** An arrow into the state or the parameters from a box further right: under the bottom row, not through the boxes. */
function isLoop(a: Placed, b: Placed, manual: ReadonlySet<string>): boolean {
  if (a.node.small || b.node.small || manual.has(a.node.id) || manual.has(b.node.id)) return false;
  return b.bottom && !a.bottom && a.x >= b.x + b.w - 1;
}

function loop(a: Placed, b: Placed, y: number, slot: number, slots: number, lane: number): Path {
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

/** The path from box *a* to box *b*: vertical when they overlap sideways, else a curve between their facing sides. */
export function route(a: Placed, b: Placed): Path {
  const overlap = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  if (overlap > 24) {
    const down = b.y + b.h / 2 >= a.y + a.h / 2;
    const sx = a.x + a.w / 2;
    const ex = b.x + b.w / 2;
    const sy = down ? a.y + a.h : a.y;
    const ey = down ? b.y : b.y + b.h;
    if (Math.abs(sx - ex) < 2) return { d: `M ${sx} ${sy} L ${sx} ${ey}`, label: { x: sx + 4, y: (sy + ey) / 2 } };
    const pull = Math.max(24, Math.abs(ey - sy) / 2) * (down ? 1 : -1);
    return {
      d: `M ${sx} ${sy} C ${sx} ${sy + pull}, ${ex} ${ey - pull}, ${ex} ${ey}`,
      label: { x: mid(sx, sx, ex, ex), y: mid(sy, sy + pull, ey - pull, ey) },
    };
  }
  const forward = a.x + a.w <= b.x;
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

// -- the small boxes of one variable each (split mode) ------------------------------------------------------
interface Slot {
  a: number; // which of the arrows leaving or entering the end at *a* this one is
  b: number;
  na: number; // how many there are at that end
  nb: number;
}

/** Arrows that meet at one side of a box are spread along it, so they do not run on top of each other. */
function fanOut(edges: readonly DEdge[], byId: Map<string, Placed>): Map<DEdge, Slot> {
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
function routeVariable(a: Placed, b: Placed, slot: Slot): Path {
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
