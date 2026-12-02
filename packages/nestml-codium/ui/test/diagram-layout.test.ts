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
const leaves = (l: Layout) => l.nodes.filter((n) => n.node.kind !== "group");
const inside = (a: Placed, outer: Placed, slack = 0.5) =>
  a.x >= outer.x - slack &&
  a.y >= outer.y - slack &&
  a.x + a.w <= outer.x + outer.w + slack &&
  a.y + a.h <= outer.y + outer.h + slack;
/** The distance between two boxes (0 when they touch). */
const gap = (a: Placed, b: Placed) =>
  Math.hypot(Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w)), Math.max(0, a.y - (b.y + b.h), b.y - (a.y + a.h)));
const NEAR = 150;
const FREE_NEAR = 40; // "right beside" is a few steps away at most
/** The nearest of the boxes that use (or write) a free box. */
const nearestUser = (l: Layout, d: typeof diagram, id: string) =>
  Math.min(
    ...d.edges
      .flatMap((e) => (e.from === id ? [e.to] : e.to === id ? [e.from] : []))
      .map((other) => gap(at(id, l), at(other, l))),
  );
const apart = (a: Placed, b: Placed) =>
  a.x + a.w <= b.x + 0.5 || b.x + b.w <= a.x + 0.5 || a.y + a.h <= b.y + 0.5 || b.y + b.h <= a.y + 0.5;

describe("layoutDiagram", () => {
  it("places every box, none on top of another, everything inside the drawing", () => {
    expect(layout.nodes).toHaveLength(diagram.nodes.length);
    const boxes = leaves(layout);
    for (let i = 0; i < boxes.length; i++) {
      const n = boxes[i];
      expect(n.x).toBeGreaterThanOrEqual(layout.originX);
      expect(n.y).toBeGreaterThanOrEqual(layout.originY);
      expect(n.x + n.w).toBeLessThanOrEqual(layout.originX + layout.width);
      expect(n.y + n.h).toBeLessThanOrEqual(layout.originY + layout.height);
      for (let j = i + 1; j < boxes.length; j++)
        expect(apart(n, boxes[j]), `${n.node.id} / ${boxes[j].node.id}`).toBe(true);
    }
  });

  it("draws a frame round the members of every group, and the frame of a group inside the frame of the group it is in", () => {
    const frames = layout.nodes.filter((n) => n.node.kind === "group");
    expect(frames.map((f) => f.node.id)).toEqual(["grp:update", "grp:0", "grp:1", "grp:2"]);
    for (const n of layout.nodes) {
      if (n.node.parent) expect(inside(n, at(n.node.parent)), `${n.node.id} in ${n.node.parent}`).toBe(true);
    }
    expect(at("grp:update").w).toBeGreaterThan(0);
    // a box that is not a member is not inside a frame
    for (const f of frames) expect(inside(at("eq:V_m'"), f), `V_m' in ${f.node.id}`).toBe(false);
  });

  it("stacks every box of the update block in one column, one under the other, in the order of the code", () => {
    const code = ["up:0", "st:0:0", "up:1", "st:1:0", "up:2", "st:2:0", "st:2:1", "emit:2"];
    const column = code.map((id) => at(id));
    for (let i = 1; i < column.length; i++)
      expect(column[i].y, `${code[i - 1]} above ${code[i]}`).toBeGreaterThan(column[i - 1].y + column[i - 1].h - 0.5);
    const centres = column.map((p) => p.x + p.w / 2);
    expect(Math.max(...centres) - Math.min(...centres)).toBeLessThan(0.5); // one column, exactly
  });

  it("makes the column a row when the flow runs left to right", () => {
    const lr = layoutDiagram(diagram, { direction: "LR" });
    const code = ["up:0", "st:0:0", "up:1", "st:1:0", "up:2", "st:2:0", "st:2:1", "emit:2"];
    const row = code.map((id) => at(id, lr));
    for (let i = 1; i < row.length; i++) expect(row[i].x).toBeGreaterThan(row[i - 1].x + row[i - 1].w - 0.5);
    const centres = row.map((p) => p.y + p.h / 2);
    expect(Math.max(...centres) - Math.min(...centres)).toBeLessThan(0.5);
  });

  it("routes the arrows at the aligned boxes again, so that each still starts and ends at its boxes", () => {
    for (const e of layout.edges.filter((x) => x.edge.from.startsWith("st:") || x.edge.to.startsWith("st:"))) {
      expect(onBox(first(e.d), at(e.edge.from)), `${e.edge.from} -> ${e.edge.to}`).toBe(true);
      expect(onBox(last(e.d), at(e.edge.to)), `${e.edge.from} -> ${e.edge.to}`).toBe(true);
    }
  });

  it("stacks the groups of the update block one under the other, in the order of the code", () => {
    const g = ["grp:0", "grp:1", "grp:2"].map((id) => at(id));
    expect(g[0].y + g[0].h).toBeLessThanOrEqual(g[1].y + 0.5);
    expect(g[1].y + g[1].h).toBeLessThanOrEqual(g[2].y + 0.5);
  });

  it("runs the flow top-down: inputs, the inline, the ODE, the steps in order, emit_spike(), the output", () => {
    const chain = ["in:exc_spikes", "eq:I_syn", "eq:V_m'", "up:1", "up:2", "emit:2", "out"];
    for (let i = 1; i < chain.length; i++)
      expect(at(chain[i]).y, `${chain[i - 1]} above ${chain[i]}`).toBeGreaterThan(at(chain[i - 1]).y);
    expect(at("up:0").y).toBeLessThan(at("up:1").y); // the steps keep the order of the code
    expect(at("up:1").y).toBeLessThan(at("up:2").y);
    expect(at("up:0").y).toBeLessThan(at("st:0:0").y); // a condition is above the statements of its body
  });

  it("puts the state and the parameters right beside a box that uses them, not in the order of the flow", () => {
    for (const id of ["state", "params"]) {
      expect(nearestUser(layout, diagram, id), id).toBeLessThanOrEqual(NEAR);
      for (const p of layout.nodes.filter((n) => n.node.kind === "group"))
        expect(inside(at(id), p), `${id} in ${p.node.id}`).toBe(false);
    }
  });

  it("runs the same flow left to right when asked", () => {
    const lr = layoutDiagram(diagram, { direction: "LR" });
    const chain = ["in:exc_spikes", "eq:I_syn", "eq:V_m'", "st:1:0", "up:2", "st:2:0", "emit:2", "out"];
    for (let i = 1; i < chain.length; i++) expect(at(chain[i], lr).x).toBeGreaterThan(at(chain[i - 1], lr).x);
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
    const empty = layoutDiagram({ nodes: [], edges: [], constraints: [] });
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
      constraints: [{ from: "a", to: "nowhere" }], // an order for a box that is not there is left out too
    };
    expect(() => layoutDiagram(d)).not.toThrow();
    expect(layoutDiagram(d).edges).toEqual([]);
  });
});

describe("the inputs come first and the outputs last", () => {
  const node = (id: string, kind: "input" | "eq" | "output" | "params" | "state") => ({
    id,
    kind,
    title: id,
    desc: [],
    line: 0,
  });
  const edge = (from: string, to: string) => ({ from, to, label: "" });
  /** A coordinate along the flow: y when it runs top-down, x when it runs left to right. */
  const along = (l: Layout, id: string, direction: "TB" | "LR") => {
    const p = at(id, l);
    return direction === "TB" ? p.y + p.h / 2 : p.x + p.w / 2;
  };
  const flowKinds = new Set(["input", "kernel", "eq", "update", "emit", "output"]);

  for (const direction of ["TB", "LR"] as const) {
    it(`holds for the sample model, ${direction === "TB" ? "top-down" : "left to right"}`, () => {
      const l = layoutDiagram(diagram, { direction });
      const flow = l.nodes.filter((n) => flowKinds.has(n.node.kind));
      const inputs = flow.filter((n) => n.node.kind === "input").map((n) => along(l, n.node.id, direction));
      const outputs = flow.filter((n) => n.node.kind === "output").map((n) => along(l, n.node.id, direction));
      const others = flow
        .filter((n) => n.node.kind !== "input" && n.node.kind !== "output")
        .map((n) => along(l, n.node.id, direction));
      expect(Math.max(...inputs)).toBeLessThanOrEqual(Math.min(...others) + 0.5); // every input before everything else
      expect(Math.min(...outputs)).toBeGreaterThanOrEqual(Math.max(...others) - 0.5); // every output after everything else
      expect(new Set(inputs.map(Math.round)).size).toBe(1); // all the inputs in one line, first
    });
  }

  it("pulls an input that only a late equation uses back to the start", () => {
    const d = {
      nodes: [
        node("in:a", "input"),
        node("in:b", "input"),
        node("eq:x", "eq"),
        node("eq:y", "eq"),
        node("eq:z", "eq"),
        node("out", "output"),
      ],
      edges: [
        edge("in:a", "eq:x"),
        edge("eq:x", "eq:y"),
        edge("eq:y", "eq:z"),
        edge("in:b", "eq:z"),
        edge("eq:z", "out"),
      ],
      constraints: [],
    };
    const l = layoutDiagram(d);
    expect(along(l, "in:b", "TB")).toBeCloseTo(along(l, "in:a", "TB")); // not next to eq:z
    expect(along(l, "in:b", "TB")).toBeLessThan(along(l, "eq:x", "TB"));
  });

  it("puts an output after every other box, also one that nothing leads on from", () => {
    const d = {
      nodes: [node("in:a", "input"), node("eq:x", "eq"), node("eq:late", "eq"), node("out", "output")],
      edges: [edge("in:a", "eq:x"), edge("eq:x", "out"), edge("eq:x", "eq:late")],
      constraints: [],
    };
    const l = layoutDiagram(d);
    expect(along(l, "out", "TB")).toBeGreaterThanOrEqual(along(l, "eq:late", "TB") - 0.5);
  });

  it("leaves the state and the parameters free: each sits in the row of the box that uses it, beside it", () => {
    const d = {
      nodes: [
        node("in:a", "input"),
        node("eq:x", "eq"),
        node("eq:y", "eq"),
        node("eq:z", "eq"),
        node("params", "params"),
        node("state", "state"),
        node("out", "output"),
      ],
      edges: [
        edge("in:a", "eq:x"),
        edge("eq:x", "eq:y"),
        edge("eq:y", "eq:z"),
        edge("eq:z", "out"),
        edge("params", "eq:z"),
        edge("state", "eq:y"),
      ],
      constraints: [],
    };
    const l = layoutDiagram(d);
    expect(Math.abs(along(l, "params", "TB") - along(l, "eq:z", "TB"))).toBeLessThan(1); // the same row as what uses it
    expect(Math.abs(along(l, "state", "TB") - along(l, "eq:y", "TB"))).toBeLessThan(1);
    expect(gap(at("params", l), at("eq:z", l))).toBeLessThan(FREE_NEAR); // beside, close
    expect(apart(at("params", l), at("eq:z", l))).toBe(true);
    // and the flow is where it was without them: the same order from the first input to the output
    const order = ["in:a", "eq:x", "eq:y", "eq:z", "out"];
    for (let i = 1; i < order.length; i++)
      expect(along(l, order[i], "TB")).toBeGreaterThan(along(l, order[i - 1], "TB"));
  });

  it("puts a box with nothing to join in the corner and does not let free boxes overlap each other", () => {
    const d = {
      nodes: [node("eq:x", "eq"), node("params", "params"), node("state", "state"), node("lonely", "params")],
      edges: [edge("params", "eq:x"), edge("state", "eq:x")],
      constraints: [],
    };
    const l = layoutDiagram(d);
    const boxes = l.nodes;
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++)
        expect(apart(boxes[i], boxes[j]), `${boxes[i].node.id} / ${boxes[j].node.id}`).toBe(true);
  });

  it("does nothing special for a diagram without inputs or without outputs", () => {
    const only = { nodes: [node("eq:x", "eq"), node("eq:y", "eq")], edges: [edge("eq:x", "eq:y")], constraints: [] };
    expect(layoutDiagram(only).nodes).toHaveLength(2);
    expect(() => layoutDiagram({ nodes: [node("in:a", "input")], edges: [], constraints: [] })).not.toThrow();
  });

  it("does not show the two invisible boxes", () => {
    expect(layout.nodes.map((n) => n.node.id).some((id) => id.startsWith("\u0000"))).toBe(false);
  });
});

describe("split mode", () => {
  const split = layoutDiagram(buildDiagram(IAF, { split: true }));
  it("has a small box per variable, none on top of another", () => {
    const small = split.nodes.filter((n) => n.node.small);
    expect(small).toHaveLength(11);
    for (const n of small) expect(n.w).toBe(VAR_W);
    const boxes = leaves(split);
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++)
        expect(apart(boxes[i], boxes[j]), `${boxes[i].node.id} / ${boxes[j].node.id}`).toBe(true);
    }
  });
  it("puts a variable right beside a box that uses it", () => {
    for (const id of ["param:V_th", "param:E_L", "state:V_m", "state:refr_t"])
      expect(nearestUser(split, buildDiagram(IAF, { split: true }), id), id).toBeLessThanOrEqual(NEAR);
    expect(gap(at("param:V_th", split), at("up:2", split))).toBeLessThanOrEqual(NEAR);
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

describe("a frame follows the boxes in it", () => {
  it("grows to hold a box that was moved out of it, and shrinks back when it is put back", () => {
    const l = layoutDiagram(diagram);
    const before = { ...at("grp:2", l) };
    const member = at("st:2:1", l);
    const home = member.x;
    member.x = before.x + before.w + 300; // out past the right edge of the frame
    l.manual.add("st:2:1");
    measure(l, diagram.edges);
    const grown = at("grp:2", l);
    expect(grown.w).toBeGreaterThan(before.w + 250);
    expect(inside(member, grown)).toBe(true);
    expect(inside(at("grp:2", l), at("grp:update", l))).toBe(true); // and the frame round it follows
    member.x = home;
    measure(l, diagram.edges);
    expect(at("grp:2", l).w).toBeCloseTo(before.w);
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
