import { describe, expect, it } from "vitest";
import { GAP_X, GAP_Y, NODE_W, VAR_W, layoutDiagram, measure, stackNear } from "../src/diagram-layout";
import { route } from "../src/diagram-routes";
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

describe("stackNear", () => {
  it("keeps boxes where they want to be when they fit", () => {
    expect(stackNear([0, 200, 400], [50, 50, 50], 10)).toEqual([0, 200, 400]);
  });
  it("pushes boxes that want the same place apart by the gap, around that place", () => {
    const tops = stackNear([100, 100], [40, 40], 20);
    expect(tops[1] - tops[0]).toBeCloseTo(60);
    expect((tops[0] + tops[1]) / 2).toBeCloseTo(100); // centred on what they wanted (least squares)
  });
  it("keeps the order it is given, even when the wishes cross", () => {
    const tops = stackNear([300, 100], [40, 40], 10);
    expect(tops[1]).toBeGreaterThanOrEqual(tops[0] + 50);
  });
  it("handles nothing and one", () => {
    expect(stackNear([], [], 10)).toEqual([]);
    expect(stackNear([42], [10], 10)).toEqual([42]);
  });
});

describe("the placement inside a column", () => {
  const node = (id: string, kind: "input" | "eq") => ({ id, kind, title: id, desc: [], line: 0 });
  const edge = (from: string, to: string) => ({ from, to, label: "" });
  const centre = (l: ReturnType<typeof layoutDiagram>, id: string) => {
    const p = l.nodes.find((n) => n.node.id === id)!;
    return p.y + p.h / 2;
  };

  it("orders a column so that arrows do not cross", () => {
    const l = layoutDiagram({
      nodes: [node("in:a", "input"), node("in:b", "input"), node("eq:x", "eq"), node("eq:y", "eq")],
      edges: [edge("in:a", "eq:y"), edge("in:b", "eq:x")], // written in the order that would cross
    });
    expect(Math.sign(centre(l, "in:a") - centre(l, "in:b"))).toBe(Math.sign(centre(l, "eq:y") - centre(l, "eq:x")));
  });
  it("puts a box level with the box it is joined to", () => {
    const l = layoutDiagram({
      nodes: [node("in:a", "input"), node("in:b", "input"), node("in:c", "input"), node("eq:x", "eq")],
      edges: [edge("in:c", "eq:x")],
    });
    expect(Math.abs(centre(l, "eq:x") - centre(l, "in:c"))).toBeLessThan(1); // a straight arrow
  });
  it("never lets boxes of a column overlap, and keeps the update steps in the order of the code", () => {
    const real = layoutDiagram(buildDiagram(IAF));
    for (let col = 0; col < 6; col++) {
      const column = real.nodes.filter((n) => n.col === col && !n.bottom).sort((a, b) => a.y - b.y);
      for (let i = 1; i < column.length; i++)
        expect(column[i].y).toBeGreaterThanOrEqual(column[i - 1].y + column[i - 1].h + GAP_Y - 0.001);
    }
    const steps = real.nodes.filter((n) => n.node.id.startsWith("up:")).sort((a, b) => a.y - b.y);
    expect(steps.map((n) => n.node.id)).toEqual(["up:0", "up:1", "up:2"]);
    expect(Math.min(...real.nodes.map((n) => n.y))).toBeGreaterThanOrEqual(24); // nothing above the margin
  });
  it("is the same every time", () => {
    expect(JSON.stringify(layoutDiagram(buildDiagram(IAF)))).toBe(JSON.stringify(layoutDiagram(buildDiagram(IAF))));
  });
});

describe("a box moved by hand", () => {
  const d = buildDiagram(IAF);
  const moved = layoutDiagram(d, new Map([["eq:V_m'", { x: 1000, y: 600 }]]));
  const base = layoutDiagram(d);
  it("is where the user put it, and is remembered as moved", () => {
    const p = moved.nodes.find((n) => n.node.id === "eq:V_m'")!;
    expect([p.x, p.y]).toEqual([1000, 600]);
    expect([...moved.manual]).toEqual(["eq:V_m'"]);
    expect(base.manual.size).toBe(0);
  });
  it("has its arrows follow it", () => {
    const into = (l: typeof moved) => l.edges.find((e) => e.edge.from === "eq:I_syn" && e.edge.to === "eq:V_m'")!.d;
    expect(into(moved)).not.toBe(into(base));
    expect(into(moved)).toMatch(/ 1000 \d+(\.\d+)?$/); // ends at the left side of the box
  });
  it("is measured again after a move", () => {
    const m = measure(
      moved.nodes,
      moved.edges.map((e) => e.edge),
      moved.manual,
    );
    expect(m.width).toBeGreaterThan(1000 + NODE_W);
    expect(m.edges).toHaveLength(moved.edges.length);
  });
  it("does not make an arrow into the state loop under the bottom row once the box is moved", () => {
    const writes = moved.edges.filter((e) => e.edge.to === "state" && e.edge.from === "up:1");
    expect(writes).toHaveLength(1);
    const lower = layoutDiagram(d, new Map([["up:1", { x: 400, y: 300 }]]));
    expect(lower.edges.find((e) => e.edge.from === "up:1" && e.edge.to === "state")!.d).not.toContain(" Q ");
  });
});

describe("route", () => {
  const box = (x: number, y: number) => ({
    node: { id: `${x},${y}`, kind: "eq" as const, title: "", desc: [], line: 0 },
    x,
    y,
    w: 100,
    h: 50,
    col: 0,
    bottom: false,
  });
  it("runs sideways between boxes side by side, from the right side of one to the left side of the other", () => {
    expect(route(box(0, 0), box(300, 100)).d).toMatch(/^M 100 25 C .* 300 125$/);
    expect(route(box(300, 100), box(0, 0)).d).toMatch(/^M 300 125 C .* 100 25$/);
  });
  it("runs vertically between boxes above each other", () => {
    expect(route(box(0, 0), box(0, 200)).d).toBe("M 50 50 L 50 200");
    expect(route(box(0, 200), box(10, 0)).d).toMatch(/^M 50 200 C .* 60 50$/);
  });
});
