import { describe, expect, it } from "vitest";
import { GAP_X, NODE_W, VAR_W, layoutDiagram } from "../src/diagram-layout";
import { buildDiagram } from "../src/diagram-model";
import { IAF } from "./iaf";

const layout = layoutDiagram(buildDiagram(IAF));
const at = (id: string) => layout.nodes.find((n) => n.node.id === id)!;

describe("layoutDiagram", () => {
  it("puts inputs, equations, the update steps and the output in columns, left to right", () => {
    const cols = (ids: string[]) => ids.map((id) => at(id).col);
    expect(cols(["in:exc_spikes", "in:I_stim"])).toEqual([0, 0]);
    expect(at("eq:I_syn").col).toBe(1);
    expect(at("eq:V_m'").col).toBe(2); // it reads the inline: one column after it
    expect(cols(["up:0", "up:1", "up:2"])).toEqual([3, 3, 3]);
    expect(at("emit:2").col).toBe(4); // emit_spike() has its own column, between the update steps and the output
    expect(at("out").col).toBe(5);
  });
  it("stacks a column without overlap and keeps the order of the text", () => {
    const column = layout.nodes.filter((n) => n.col === 3 && !n.bottom);
    expect(column.map((n) => n.node.id)).toEqual(["up:0", "up:1", "up:2"]);
    for (let i = 1; i < column.length; i++)
      expect(column[i].y).toBeGreaterThanOrEqual(column[i - 1].y + column[i - 1].h);
  });
  it("puts the state and the parameters in a row under everything else", () => {
    const main = Math.max(...layout.nodes.filter((n) => !n.bottom).map((n) => n.y + n.h));
    expect(at("state").y).toBeGreaterThan(main);
    expect(at("params").y).toBe(at("state").y);
    expect(at("state").x).not.toBe(at("params").x);
  });
  it("draws a path for every edge and fits everything in its size", () => {
    expect(layout.edges).toHaveLength(buildDiagram(IAF).edges.length);
    for (const n of layout.nodes) {
      expect(n.x + n.w).toBeLessThanOrEqual(layout.width);
      expect(n.y + n.h).toBeLessThanOrEqual(layout.height);
    }
    expect(layout.width).toBeGreaterThanOrEqual(6 * NODE_W + 5 * GAP_X);
    for (const e of layout.edges) expect(e.d).toMatch(/^M [\d. -]+ [CLQ] /);
  });
  it("loops the arrows back into the state and parameters under the bottom row, not through the boxes", () => {
    const back = layout.edges.filter((e) => e.edge.to === "state" && e.edge.from.startsWith("up:"));
    expect(back.length).toBeGreaterThan(1);
    const rowBottom = at("state").y + at("state").h;
    for (const e of back) {
      const ys = [...e.d.matchAll(/ L [\d.]+ ([\d.]+)/g)].map((m) => Number(m[1]));
      expect(Math.max(...ys)).toBeGreaterThan(rowBottom);
    }
    expect(new Set(back.map((e) => e.d.match(/ L ([\d.]+) ([\d.]+)$/)![1])).size).toBe(back.length); // each arrives at its own x
    expect(layout.height).toBeGreaterThan(rowBottom);
  });
  describe("split mode", () => {
    const split = layoutDiagram(buildDiagram(IAF, { split: true }));
    const small = split.nodes.filter((n) => n.node.small);
    it("puts a small box per variable under the column of the first box that uses it", () => {
      expect(small).toHaveLength(11);
      const main = Math.max(...split.nodes.filter((n) => !n.node.small && !n.bottom).map((n) => n.y + n.h));
      for (const n of small) {
        expect(n.w).toBe(VAR_W);
        expect(n.y).toBeGreaterThan(main);
      }
      const col = (id: string) => split.nodes.find((n) => n.node.id === id)!.col;
      expect(col("param:E_L")).toBe(2); // the membrane equation is in column 2
      expect(col("state:V_m")).toBe(2);
      expect(col("param:V_th")).toBe(3); // the update steps
      expect(col("state:refr_t")).toBe(3);
      expect(col("param:tau_syn_exc")).toBe(1); // used by the kernel of I_syn
      const x = (id: string) => split.nodes.find((n) => n.node.id === id)!.x;
      expect(x("param:V_th")).toBeGreaterThanOrEqual(x("up:0"));
      expect(x("param:V_th") + VAR_W).toBeLessThanOrEqual(x("up:0") + NODE_W + GAP_X); // not under the next column
    });
    it("does not overlap the boxes", () => {
      for (let i = 0; i < split.nodes.length; i++) {
        for (let j = i + 1; j < split.nodes.length; j++) {
          const a = split.nodes[i];
          const b = split.nodes[j];
          const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
          expect(apart, `${a.node.id} and ${b.node.id}`).toBe(true);
        }
      }
    });
    it("fans the arrows out along the side of a box that several meet at", () => {
      const into = split.edges.filter((e) => e.edge.to === "eq:V_m'" && e.edge.from.startsWith("param:"));
      const ends = new Set(into.map((e) => e.d.match(/ ([\d.]+) ([\d.]+)$/)![1]));
      expect(into.length).toBeGreaterThan(2);
      expect(ends.size).toBe(into.length);
    });
    it("draws an arrow for every edge", () =>
      expect(split.edges).toHaveLength(buildDiagram(IAF, { split: true }).edges.length));
  });
  it("lays out nothing for an empty diagram", () => {
    const empty = layoutDiagram({ nodes: [], edges: [] });
    expect(empty.nodes).toEqual([]);
    expect(empty.width).toBeGreaterThan(0);
  });
});
