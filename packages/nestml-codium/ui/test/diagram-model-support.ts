import { buildDiagram } from "../src/diagram-model";

export const has = (d: ReturnType<typeof buildDiagram>, from: string, to: string) =>
  d.edges.find((e) => e.from === from && e.to === to);

/** The variables an arrow joins to `id`: `into(d, "up:4", "param")` is the parameters read by that row. */
export const into = (d: ReturnType<typeof buildDiagram>, id: string, kind: "state" | "param") =>
  d.edges
    .filter((e) => e.to === id && e.from.startsWith(`${kind}:`))
    .map((e) => e.from.slice(kind.length + 1))
    .sort();
export const outOf = (d: ReturnType<typeof buildDiagram>, id: string) =>
  d.edges
    .filter((e) => e.from === id && e.to.startsWith("state:"))
    .map((e) => e.to.slice(6))
    .sort();

export type Built = ReturnType<typeof buildDiagram>;
export const node = (d: Built, id: string) => d.nodes.find((n) => n.id === id);
export const rowOf = (d: Built, id: string) => d.nodes.flatMap((n) => n.rows ?? []).find((r) => r.id === id);
