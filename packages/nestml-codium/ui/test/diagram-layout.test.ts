import { describe, expect, it } from "vitest";
import { NODE_W, VAR_W, layoutDiagram, measure, smooth } from "../src/diagram-layout";
import type { Layout, Placed } from "../src/diagram-layout";
import { buildDiagram } from "../src/diagram-model";
import { route } from "../src/diagram-routes";
import { IAF } from "./iaf";

const diagram = buildDiagram(IAF);
const layout = layoutDiagram(diagram);
const at = (id: string, l: Layout = layout) => l.nodes.find((n) => n.node.id === id)!;
const numbers = (d: string) => (d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
const first = (d: string) => numbers(d).slice(0, 2);
const last = (d: string) => numbers(d).slice(-2);
/** Is the point on the outline of the box, give or take a pixel or two? */
const onBox = ([x, y]: number[], p: Placed, slack = 2) =>
  x >= p.x - slack && x <= p.x + p.w + slack && y >= p.y - slack && y <= p.y + p.h + slack;
const apart = (a: Placed, b: Placed) =>
  a.x + a.w <= b.x + 0.5 || b.x + b.w <= a.x + 0.5 || a.y + a.h <= b.y + 0.5 || b.y + b.h <= a.y + 0.5;

describe("layoutDiagram", () => {
  it("places every box, none on top of another, nothing outside the drawing", () => {
    expect(layout.nodes).toHaveLength(diagram.nodes.length);
    for (let i = 0; i < layout.nodes.length; i++) {
      const n = layout.nodes[i];
      expect(n.x).toBeGreaterThanOrEqual(0);
      expect(n.y).toBeGreaterThanOrEqual(0);
      expect(n.x + n.w).toBeLessThanOrEqual(layout.width);
      expect(n.y + n.h).toBeLessThanOrEqual(layout.height);
      for (let j = i + 1; j < layout.nodes.length; j++)
        expect(apart(n, layout.nodes[j]), `${n.node.id} / ${layout.nodes[j].node.id}`).toBe(true);
    }
  });

  it("runs the flow top-down: inputs, the inline, the ODE, the steps in order, emit_spike(), the output", () => {
    const chain = ["in:exc_spikes", "eq:I_syn", "eq:V_m'", "up:1", "up:2", "emit:2", "out"];
    for (let i = 1; i < chain.length; i++)
      expect(at(chain[i]).y, `${chain[i - 1]} above ${chain[i]}`).toBeGreaterThan(at(chain[i - 1]).y);
    expect(at("up:0").y).toBeLessThan(at("up:1").y); // the steps keep the order of the code
    expect(at("up:1").y).toBeLessThan(at("up:2").y);
  });

  it("puts the state and the parameters above what reads them, also when an update step writes the state", () => {
    expect(at("state").y).toBeLessThan(at("eq:V_m'").y);
    expect(at("state").y).toBeLessThan(at("up:0").y); // the refractory step only writes refr_t: it is still under the state
    expect(at("params").y).toBeLessThan(at("eq:V_m'").y);
    expect(at("params").y).toBeLessThan(at("up:2").y);
  });

  it("runs the same flow left to right when asked", () => {
    const lr = layoutDiagram(diagram, { direction: "LR" });
    const chain = ["in:exc_spikes", "eq:I_syn", "eq:V_m'", "up:1", "up:2", "emit:2", "out"];
    for (let i = 1; i < chain.length; i++) expect(at(chain[i], lr).x).toBeGreaterThan(at(chain[i - 1], lr).x);
    expect(lr.width).toBeGreaterThan(layout.width); // wider than tall
    expect(lr.height).toBeLessThan(layout.height);
  });

  it("draws a path for every arrow, from the box it leaves to the box it enters", () => {
    expect(layout.edges).toHaveLength(diagram.edges.length);
    for (const e of layout.edges) {
      expect(e.d).toMatch(/^M [\d. -]+( [CL] [\d. ,-]+)+$/);
      expect(onBox(first(e.d), at(e.edge.from)), `${e.edge.from} -> ${e.edge.to} starts at ${e.edge.from}`).toBe(true);
      expect(onBox(last(e.d), at(e.edge.to)), `${e.edge.from} -> ${e.edge.to} ends at ${e.edge.to}`).toBe(true);
    }
  });

  it("draws an arrow back into the state against the flow: it leaves the step and enters the state", () => {
    const back = layout.edges.find((e) => e.edge.from === "up:2" && e.edge.to === "state")!;
    expect(first(back.d)[1]).toBeGreaterThan(last(back.d)[1]); // it runs upwards
  });

  it("gives every label a place", () => {
    for (const e of layout.edges) {
      expect(Number.isFinite(e.label.x) && Number.isFinite(e.label.y)).toBe(true);
    }
  });

  it("is the same every time", () => {
    expect(JSON.stringify(layoutDiagram(diagram))).toBe(JSON.stringify(layoutDiagram(diagram)));
  });

  it("lays out nothing for an empty diagram", () => {
    const empty = layoutDiagram({ nodes: [], edges: [] });
    expect(empty.nodes).toEqual([]);
    expect(empty.width).toBeGreaterThan(0);
  });

  it("ignores an arrow to a box that is not there and an arrow from a box to itself", () => {
    const d = {
      nodes: [{ id: "a", kind: "eq" as const, title: "a", desc: [], line: 0 }],
      edges: [
        { from: "a", to: "a", label: "" },
        { from: "a", to: "zz", label: "" },
      ],
    };
    expect(() => layoutDiagram(d)).not.toThrow();
    expect(layoutDiagram(d).edges).toEqual([]);
  });
});

describe("split mode", () => {
  const split = layoutDiagram(buildDiagram(IAF, { split: true }));
  it("has a small box per variable, none on top of another", () => {
    const small = split.nodes.filter((n) => n.node.small);
    expect(small).toHaveLength(11);
    for (const n of small) expect(n.w).toBe(VAR_W);
    for (let i = 0; i < split.nodes.length; i++) {
      for (let j = i + 1; j < split.nodes.length; j++) expect(apart(split.nodes[i], split.nodes[j])).toBe(true);
    }
  });
  it("puts a variable above the box that uses it", () => {
    expect(at("param:V_th", split).y).toBeLessThan(at("up:2", split).y);
    expect(at("state:V_m", split).y).toBeLessThan(at("eq:V_m'", split).y);
  });
});

describe("smooth", () => {
  it("is a straight line for two points and a curve through all of them for more", () => {
    expect(
      smooth([
        { x: 0, y: 0 },
        { x: 10, y: 20 },
      ]),
    ).toBe("M 0 0 L 10 20");
    const d = smooth([
      { x: 0, y: 0 },
      { x: 10, y: 20 },
      { x: 30, y: 20 },
      { x: 40, y: 50 },
    ]);
    expect(d.match(/ C /g)).toHaveLength(3);
    expect(last(d)).toEqual([40, 50]);
  });
  it("is empty for fewer than two points", () => expect(smooth([{ x: 1, y: 1 }])).toBe(""));
});

describe("a box moved by hand", () => {
  const base = layoutDiagram(diagram);
  const moved = layoutDiagram(diagram, { manual: new Map([["eq:V_m'", { x: 900, y: 700 }]]) });
  const key = (e: { edge: { from: string; to: string } }) => `${e.edge.from}>${e.edge.to}`;
  it("is where the user put it, and is remembered as moved", () => {
    const p = at("eq:V_m'", moved);
    expect([p.x, p.y]).toEqual([900, 700]);
    expect([...moved.manual]).toEqual(["eq:V_m'"]);
    expect(base.manual.size).toBe(0);
  });
  it("has the arrows at it follow it, and leaves the others as the layout drew them", () => {
    const paths = (l: Layout) => new Map(l.edges.map((e) => [key(e), e.d]));
    const a = paths(base);
    const b = paths(moved);
    for (const [k, d] of b) {
      const touches = k.includes("eq:V_m'");
      expect(d === a.get(k), k).toBe(!touches);
    }
    expect(onBox(last(b.get("eq:I_syn>eq:V_m'")!), at("eq:V_m'", moved))).toBe(true);
  });
  it("is measured again when a box is moved after the layout", () => {
    const l = layoutDiagram(diagram);
    const p = at("out", l);
    p.x = 2000;
    l.manual.add("out");
    measure(l, diagram.edges);
    expect(l.width).toBeGreaterThan(2000 + NODE_W);
    expect(onBox(last(l.edges.find((e) => e.edge.to === "out")!.d), p)).toBe(true);
  });
});

describe("route", () => {
  const box = (x: number, y: number): Placed => ({
    node: { id: `${x},${y}`, kind: "eq", title: "", desc: [], line: 0 },
    x,
    y,
    w: 100,
    h: 50,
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
