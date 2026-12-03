import { rowCentre } from "../src/diagram-geometry";
import { layoutDiagram } from "../src/diagram-layout";
import type { Layout, Placed } from "../src/diagram-layout";
import { buildDiagram } from "../src/diagram-model";
import { IAF } from "./iaf";

export const diagram = buildDiagram(IAF);
export const layout = layoutDiagram(diagram);
export const at = (id: string, l: Layout = layout) => l.nodes.find((n) => n.node.id === id)!;
export const numbers = (d: string) => (d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
export const first = (d: string) => numbers(d).slice(0, 2);
export const last = (d: string) => numbers(d).slice(-2);
/** The height of the line of a block that a row id names. */
export const rowY = (l: Layout, rowId: string) => {
  const block = l.nodes.find((n) => n.node.rows?.some((r) => r.id === rowId))!;
  return (
    block.y +
    rowCentre(
      block.node,
      block.node.rows!.findIndex((r) => r.id === rowId),
    )
  );
};
/** Is the point at the end of an arrow where an arrow to *id* should end: on the box, or at the side of a block at the line? */
export const ends = (l: Layout, point: number[], id: string, slack = 2) => {
  const row = l.nodes.flatMap((n) => (n.node.rows ?? []).map((r) => ({ n, r }))).find((x) => x.r.id === id);
  if (row) {
    const sideX = Math.abs(point[0] - row.n.x) < slack || Math.abs(point[0] - (row.n.x + row.n.w)) < slack;
    return sideX && Math.abs(point[1] - rowY(l, id)) < slack;
  }
  const p = at(id, l);
  return (
    point[0] >= p.x - slack && point[0] <= p.x + p.w + slack && point[1] >= p.y - slack && point[1] <= p.y + p.h + slack
  );
};
/** The distance between two boxes (0 when they touch). */
export const gap = (a: Placed, b: Placed) =>
  Math.hypot(Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w)), Math.max(0, a.y - (b.y + b.h), b.y - (a.y + a.h)));
export const NEAR = 200; // "right beside" is a few steps away at most
export const FREE_NEAR = 40;
export const apart = (a: Placed, b: Placed) =>
  a.x + a.w <= b.x + 0.5 || b.x + b.w <= a.x + 0.5 || a.y + a.h <= b.y + 0.5 || b.y + b.h <= a.y + 0.5;
export const owner = (d: typeof diagram, id: string) =>
  d.nodes.find((n) => n.id === id || n.rows?.some((r) => r.id === id))!.id;
/** The nearest of the boxes that use (or write) a free box. */
export const nearestUser = (l: Layout, d: typeof diagram, id: string) =>
  Math.min(
    ...d.edges
      .flatMap((e) => (owner(d, e.from) === id ? [e.to] : owner(d, e.to) === id ? [e.from] : []))
      .map((other) => gap(at(id, l), at(owner(d, other), l))),
  );
