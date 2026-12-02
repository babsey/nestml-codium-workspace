// How an arrow runs between two boxes that are not where the layout put them (a box the user moved): a curve between
// the facing sides of boxes side by side, a vertical one between boxes above each other. The other arrows keep the path
// the layout engine found for them (around the boxes in between).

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

/**
 * The arrows for the boxes as they are now: *base* has the path the layout engine found for each arrow; an arrow at a
 * box in *manual* (moved by hand) is routed again, so it follows the box.
 */
export function routeEdges(
  nodes: readonly Placed[],
  edges: readonly DEdge[],
  manual: ReadonlySet<string>,
  base: ReadonlyMap<DEdge, Path>,
): DrawnEdge[] {
  const byId = new Map(nodes.map((p) => [p.node.id, p]));
  const out: DrawnEdge[] = [];
  for (const edge of edges) {
    const a = byId.get(edge.from);
    const b = byId.get(edge.to);
    if (!a || !b || edge.from === edge.to) continue; // an arrow from a box to itself has nowhere to go
    const kept = base.get(edge);
    out.push({ edge, ...(kept && !manual.has(edge.from) && !manual.has(edge.to) ? kept : route(a, b)) });
  }
  return out;
}
