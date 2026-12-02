import { describe, expect, it } from "vitest";
import { ROW_H, blockHeight, rowCentre } from "../src/diagram-geometry";
import { NODE_W, VAR_W, layoutDiagram, measure } from "../src/diagram-layout";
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
/** The height of the line of a block that a row id names. */
const rowY = (l: Layout, rowId: string) => {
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
const ends = (l: Layout, point: number[], id: string, slack = 2) => {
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
const gap = (a: Placed, b: Placed) =>
  Math.hypot(Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w)), Math.max(0, a.y - (b.y + b.h), b.y - (a.y + a.h)));
const NEAR = 200; // "right beside" is a few steps away at most
const FREE_NEAR = 40;
const apart = (a: Placed, b: Placed) =>
  a.x + a.w <= b.x + 0.5 || b.x + b.w <= a.x + 0.5 || a.y + a.h <= b.y + 0.5 || b.y + b.h <= a.y + 0.5;
const owner = (d: typeof diagram, id: string) =>
  d.nodes.find((n) => n.id === id || n.rows?.some((r) => r.id === id))!.id;
/** The nearest of the boxes that use (or write) a free box. */
const nearestUser = (l: Layout, d: typeof diagram, id: string) =>
  Math.min(
    ...d.edges
      .flatMap((e) => (owner(d, e.from) === id ? [e.to] : owner(d, e.to) === id ? [e.from] : []))
      .map((other) => gap(at(id, l), at(owner(d, other), l))),
  );

describe("layoutDiagram", () => {
  it("places every box, none on top of another, everything inside the drawing", () => {
    expect(layout.nodes).toHaveLength(diagram.nodes.length);
    for (let i = 0; i < layout.nodes.length; i++) {
      const n = layout.nodes[i];
      expect(n.x).toBeGreaterThanOrEqual(layout.originX);
      expect(n.y).toBeGreaterThanOrEqual(layout.originY);
      expect(n.x + n.w).toBeLessThanOrEqual(layout.originX + layout.width);
      expect(n.y + n.h).toBeLessThanOrEqual(layout.originY + layout.height);
      for (let j = i + 1; j < layout.nodes.length; j++)
        expect(apart(n, layout.nodes[j]), `${n.node.id} / ${layout.nodes[j].node.id}`).toBe(true);
    }
  });

  it("makes the update block one box, as high as its rows, with a title bar", () => {
    const block = at("blk:update");
    expect(block.h).toBe(blockHeight(block.node));
    expect(block.h).toBeGreaterThan(8 * ROW_H); // eight rows
    expect(layout.nodes.filter((n) => n.node.kind === "block").map((n) => n.node.id)).toEqual([
      "blk:equations",
      "blk:update",
    ]);
  });

  it("puts the blocks in columns, left to right: inputs and parameters, equations, state, update, output", () => {
    const x = (id: string) => at(id).x;
    expect(x("blk:input")).toBe(x("blk:params")); // one column, one under the other
    expect(at("blk:input").y + at("blk:input").h).toBeLessThan(at("blk:params").y);
    const chain = ["blk:input", "blk:equations", "blk:state", "blk:update", "blk:output"];
    for (let i = 1; i < chain.length; i++)
      expect(x(chain[i]), `${chain[i - 1]} left of ${chain[i]}`).toBeGreaterThan(x(chain[i - 1]) + at(chain[i - 1]).w);
  });

  it("runs the same flow with a box for each kernel, inline and ODE when split: a kernel above the inline it convolves with", () => {
    const split = layoutDiagram(buildDiagram(IAF, { split: true }));
    expect(at("kernel:I_kernel_exc", split).y).toBeLessThan(at("eq:I_syn", split).y);
    const chain = ["in:exc_spikes", "eq:I_syn", "eq:V_m'", "blk:update", "out"];
    for (let i = 1; i < chain.length; i++) expect(at(chain[i], split).y).toBeGreaterThan(at(chain[i - 1], split).y);
  });

  it("stacks the handlers and the update block in one column, and leaves out the columns with nothing in them", () => {
    const m = layoutDiagram(
      buildDiagram(
        "model m:\n    state:\n        a real = 0\n    equations:\n        a' = 1\n    input:\n        s <- spike\n    update:\n        integrate_odes()\n    onReceive(s):\n        a += 1\n    onCondition(a > 1):\n        a = 0\n",
      ),
    );
    expect(at("blk:update", m).x).toBe(at("blk:rx0", m).x);
    expect(at("blk:update", m).x).toBe(at("blk:rx1", m).x);
    expect(at("blk:rx0", m).y).toBeGreaterThan(at("blk:update", m).y + at("blk:update", m).h);
    expect(m.nodes.some((p) => p.node.kind === "params")).toBe(false); // no parameters: no column for them
  });

  it("puts the state right beside a box that uses it, not in the order of the flow", () => {
    expect(nearestUser(layout, diagram, "blk:state")).toBeLessThanOrEqual(NEAR);
  });

  it("puts the parameters in the column of the inputs: the same middle line, and the state never further left", () => {
    const params = at("blk:params");
    const input = at("blk:input");
    expect(Math.abs(params.x + params.w / 2 - (input.x + input.w / 2))).toBeLessThan(1);
    expect(at("blk:state").x).toBeGreaterThanOrEqual(params.x);
    expect(apart(params, input)).toBe(true);
  });

  it("runs the same flow left to right when asked", () => {
    const lr = layoutDiagram(diagram, { direction: "LR" });
    const chain = ["blk:input", "blk:equations", "blk:update", "blk:output"];
    for (let i = 1; i < chain.length; i++) expect(at(chain[i], lr).x).toBeGreaterThan(at(chain[i - 1], lr).x);
  });

  it("draws a path for every arrow, from the box or the line it leaves to the box or the line it enters", () => {
    // an arrow between two lines of the same box is not drawn: the rows say the order
    const drawn = diagram.edges.filter((e) => owner(diagram, e.from) !== owner(diagram, e.to));
    expect(layout.edges).toHaveLength(drawn.length);
    expect(drawn.length).toBeLessThan(diagram.edges.length);
    for (const e of layout.edges) {
      expect(e.d).toMatch(/^M [\d. -]+( [CL] [\d. ,-]+)+$/);
      expect(ends(layout, first(e.d), e.edge.from), `${e.edge.from} -> ${e.edge.to} starts at ${e.edge.from}`).toBe(
        true,
      );
      expect(ends(layout, last(e.d), e.edge.to), `${e.edge.from} -> ${e.edge.to} ends at ${e.edge.to}`).toBe(true);
    }
  });

  it("ends the arrows at the line they are about: the ODE at integrate_odes(), the spike from emit_spike(), the writes from the ifs", () => {
    const edge = (from: string, to: string) => layout.edges.find((e) => e.edge.from === from && e.edge.to === to)!;
    expect(Math.abs(last(edge("eq:V_m'", "up:3").d)[1] - rowY(layout, "up:3"))).toBeLessThan(1);
    expect(Math.abs(first(edge("up:7", "out").d)[1] - rowY(layout, "up:7"))).toBeLessThan(1);
    expect(Math.abs(first(edge("up:4", "state:V_m").d)[1] - rowY(layout, "up:4"))).toBeLessThan(1);
    // different rows of the block: different heights
    expect(rowY(layout, "up:7")).toBeGreaterThan(rowY(layout, "up:3"));
  });

  it("ends the arrows at the rows of the equations too: the input at the inline, the time constants at their kernels", () => {
    const edge = (from: string, to: string) => layout.edges.find((e) => e.edge.from === from && e.edge.to === to)!;
    expect(Math.abs(last(edge("in:exc_spikes", "eq:I_syn").d)[1] - rowY(layout, "eq:I_syn"))).toBeLessThan(1);
    expect(
      Math.abs(last(edge("param:tau_syn_exc", "kernel:I_kernel_exc").d)[1] - rowY(layout, "kernel:I_kernel_exc")),
    ).toBeLessThan(1);
    expect(Math.abs(first(edge("eq:V_m'", "up:3").d)[1] - rowY(layout, "eq:V_m'"))).toBeLessThan(1); // from the ODE row to the integrate row
    expect(rowY(layout, "eq:V_m'")).toBeGreaterThan(rowY(layout, "eq:I_syn"));
  });

  it("enters a block by its left side (what it reads) and leaves it by its right side (what it defines)", () => {
    const block = at("blk:update");
    for (const e of layout.edges.filter(
      (x) =>
        (x.edge.to.startsWith("up:") || x.edge.from.startsWith("up:")) &&
        !(x.edge.from.startsWith("eq:") || x.edge.from.startsWith("kernel:")),
    )) {
      const point = e.edge.to.startsWith("up:") ? last(e.d) : first(e.d);
      const side =
        Math.abs(point[0] - block.x) < 1 ? "left" : Math.abs(point[0] - (block.x + block.w)) < 1 ? "right" : "";
      expect(side, `${e.edge.from} -> ${e.edge.to}`).not.toBe("");
      expect(side, `${e.edge.from} -> ${e.edge.to}`).toBe(e.edge.to.startsWith("up:") ? "left" : "right");
    }
  });

  it("gives every label a place", () => {
    for (const e of layout.edges) expect(Number.isFinite(e.label.x) && Number.isFinite(e.label.y)).toBe(true);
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
  const flowKinds = new Set(["input", "kernel", "eq", "block", "output"]);

  for (const direction of ["TB", "LR"] as const) {
    it(`holds for the sample model, ${direction === "TB" ? "top-down" : "left to right"}`, () => {
      const l = layoutDiagram(buildDiagram(IAF, { split: true }), { direction });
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
    expect(gap(at("params", l), at("eq:z", l))).toBeLessThan(FREE_NEAR); // beside, close
    expect(apart(at("params", l), at("eq:z", l))).toBe(true);
    const order = ["in:a", "eq:x", "eq:y", "eq:z", "out"]; // and the flow is where it was without them
    for (let i = 1; i < order.length; i++)
      expect(along(l, order[i], "TB")).toBeGreaterThan(along(l, order[i - 1], "TB"));
  });

  it("puts a box with nothing to join in the corner and does not let free boxes overlap each other", () => {
    const d = {
      nodes: [node("eq:x", "eq"), node("params", "params"), node("state", "state"), node("lonely", "params")],
      edges: [edge("params", "eq:x"), edge("state", "eq:x")],
      constraints: [],
    };
    const boxes = layoutDiagram(d).nodes;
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
  const splitDiagram = buildDiagram(IAF, { split: true });
  const split = layoutDiagram(splitDiagram);
  it("has a small box per variable, none on top of another", () => {
    const small = split.nodes.filter((n) => n.node.small);
    expect(small).toHaveLength(11);
    for (const n of small) expect(n.w).toBe(Math.max(VAR_W, Math.ceil(n.node.code!.length * 7.3) + 24)); // as wide as its line
    expect(small.every((n) => n.h === 36)).toBe(true);
    for (let i = 0; i < split.nodes.length; i++)
      for (let j = i + 1; j < split.nodes.length; j++)
        expect(apart(split.nodes[i], split.nodes[j]), `${split.nodes[i].node.id} / ${split.nodes[j].node.id}`).toBe(
          true,
        );
  });
  it("puts a variable right beside a box that uses it", () => {
    for (const id of ["state:V_m", "state:refr_t"])
      expect(nearestUser(split, splitDiagram, id), id).toBeLessThanOrEqual(NEAR);
  });
  it("leaves the parameters free in Split mode: beside a box that uses them, the inputs where the flow put them", () => {
    for (const id of ["param:V_th", "param:E_L"])
      expect(nearestUser(split, splitDiagram, id), id).toBeLessThanOrEqual(NEAR);
    const first = split.nodes.find((n) => n.node.kind === "input")!;
    const params = split.nodes.filter((n) => n.node.kind === "params");
    expect(params.some((p) => Math.abs(p.x + p.w / 2 - (first.x + first.w / 2)) > 1)).toBe(true);
  });
  it("puts a parameter close to a box that needs it, bound to no side, and in a left-to-right flow the state below its box", () => {
    for (const direction of ["TB", "LR"] as const) {
      const l = layoutDiagram(splitDiagram, { direction });
      const users = (id: string) =>
        splitDiagram.edges
          .filter((e) => e.from === id || e.to === id)
          .map((e) => at(owner(splitDiagram, e.from === id ? e.to : e.from), l));
      for (const p of l.nodes.filter((n) => n.node.kind === "params"))
        expect(Math.min(...users(p.node.id).map((u) => gap(p, u))), `${p.node.id} ${direction}`).toBeLessThanOrEqual(
          NEAR,
        );
      if (direction === "LR")
        for (const p of l.nodes.filter((n) => n.node.kind === "state"))
          expect(
            users(p.node.id).some((u) => p.y >= u.y + u.h),
            p.node.id,
          ).toBe(true);
    }
  });
  it("left to right, attaches a parameter to the left port of its box if there is room, else to the top or the bottom", () => {
    const l = layoutDiagram(splitDiagram, { direction: "LR" });
    const params = l.nodes.filter((n) => n.node.kind === "params");
    let left = 0;
    for (const p of params) {
      const e = l.edges.find((x) => x.edge.from === p.node.id)!;
      const u = at(owner(splitDiagram, e.edge.to), l);
      const [x, y] = first(e.d);
      if (p.x + p.w <= u.x) {
        left++;
        expect(x, `${p.node.id} leaves by its right side`).toBe(p.x + p.w);
        expect(last(e.d)[0], `${p.node.id} enters by the left side of its box`).toBe(u.x);
      } else {
        expect(y === p.y || y === p.y + p.h, `${p.node.id} leaves by its top or bottom`).toBe(true);
      }
    }
    expect(left).toBeGreaterThan(0); // there is room at the left of some box
  });
  it("attaches the arrows of the state by the top or the bottom in a left-to-right flow, those of a parameter by the face that looks at its box", () => {
    const l = layoutDiagram(splitDiagram, { direction: "LR" });
    const s = l.edges.find((x) => x.edge.from === "state:V_m" && x.edge.to === "eq:V_m'")!;
    const state = at("state:V_m", l);
    const target = at("eq:V_m'", l);
    expect(first(s.d)[1] === state.y || first(s.d)[1] === state.y + state.h).toBe(true);
    expect(last(s.d)[1] === target.y || last(s.d)[1] === target.y + target.h).toBe(true);
    // a parameter's arrow starts on the face of the parameter that looks at the box: never inside the parameter
    for (const e of l.edges.filter((x) => x.edge.from.startsWith("param:"))) {
      const p = at(e.edge.from, l);
      const [x, y] = first(e.d);
      const onFace = [p.x, p.x + p.w].includes(x) || [p.y, p.y + p.h].includes(y);
      expect(onFace, e.edge.from).toBe(true);
    }
  });
  it("ends the arrow of a variable at the line that uses it", () => {
    const e = split.edges.find((x) => x.edge.from === "param:V_th" && x.edge.to === "up:4")!;
    expect(ends(split, last(e.d), "up:4")).toBe(true);
  });
});

describe("a box moved by hand", () => {
  const base = layoutDiagram(diagram);
  const moved = layoutDiagram(diagram, { manual: new Map([["blk:output", { x: 900, y: 1500 }]]) });
  const key = (e: { edge: { from: string; to: string } }) => `${e.edge.from}>${e.edge.to}`;
  it("is where the user put it, and is remembered as moved", () => {
    const p = at("blk:output", moved);
    expect([p.x, p.y]).toEqual([900, 1500]);
    expect([...moved.manual]).toEqual(["blk:output"]);
    expect(base.manual.size).toBe(0);
  });
  it("has the arrows at it follow it, and leaves the others as they were", () => {
    const paths = (l: Layout) => new Map(l.edges.map((e) => [key(e), e.d]));
    const a = paths(base);
    const b = paths(moved);
    for (const [k, d] of b) expect(d === a.get(k), k).toBe(!k.endsWith(">out"));
    expect(ends(moved, last(b.get("up:7>out")!), "out")).toBe(true);
  });
  it("is measured again when a box is moved after the layout", () => {
    const l = layoutDiagram(diagram);
    const p = at("blk:output", l);
    p.x = 2000;
    l.manual.add("blk:output");
    measure(l, diagram.edges);
    expect(l.width).toBeGreaterThan(2000 + NODE_W);
    expect(ends(l, last(l.edges.find((e) => e.edge.to === "out")!.d), "out")).toBe(true);
  });
  it("has the arrows at the lines of the update block follow the block when it is moved", () => {
    const l = layoutDiagram(diagram, { manual: new Map([["blk:update", { x: 1500, y: 40 }]]) });
    expect([at("blk:update", l).x, at("blk:update", l).y]).toEqual([1500, 40]);
    for (const e of l.edges.filter((x) => x.edge.to === "up:3"))
      expect(ends(l, last(e.d), "up:3"), "the ODE arrow ends at integrate_odes() where the block is now").toBe(true);
    expect(ends(l, first(l.edges.find((e) => e.edge.from === "up:7")!.d), "up:7")).toBe(true);
  });
  it("has the arrows at the lines of the equations follow the equations box when it is moved", () => {
    const l = layoutDiagram(diagram, { manual: new Map([["blk:equations", { x: 1500, y: 700 }]]) });
    for (const e of l.edges.filter((x) => x.edge.to === "eq:I_syn")) expect(ends(l, last(e.d), "eq:I_syn")).toBe(true);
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
  it("uses the top and the bottom for a single line of code in a top-down flow, and the sides otherwise", () => {
    const code = (x: number, y: number): Placed => ({ ...box(x, y), node: { ...box(x, y).node, code: "a = 1" } });
    expect(route(code(0, 0), code(0, 200), undefined, undefined, true).d).toBe("M 50 50 L 50 200"); // out by the bottom, in by the top
    expect(route(code(0, 0), code(300, 200), undefined, undefined, true).d).toMatch(/^M 50 50 C .* 350 200$/);
    expect(route(code(0, 0), code(300, 100), undefined, undefined, false).d).toMatch(/^M 100 25 C .* 300 125$/); // left-right: the sides
    expect(route(box(0, 0), box(300, 100), undefined, undefined, true).d).toMatch(/^M 100 25 C .* 300 125$/); // not a code box
  });
  it("leaves by the right side of one box and enters by the left side of the other, whatever the order", () => {
    expect(route(box(0, 0), box(300, 100)).d).toMatch(/^M 100 25 C .* 300 125$/);
    expect(route(box(300, 100), box(0, 0)).d).toMatch(/^M 400 125 C .* 0 25$/); // the other is on the left: still out by the right
    expect(route(box(0, 0), box(0, 200)).d).toMatch(/^M 100 25 C .* 0 225$/); // below: not by the bottom
  });
  it("enters a line of a block by the left side and leaves one by the right side, at the height of the line", () => {
    expect(last(route(box(0, 0), box(300, 100), undefined, 140).d)).toEqual([300, 140]);
    expect(last(route(box(500, 0), box(300, 100), undefined, 120).d)).toEqual([300, 120]); // even if the other is on the right
    expect(first(route(box(0, 0), box(300, 100), 30).d)).toEqual([100, 30]);
    expect(first(route(box(500, 0), box(300, 100), 30).d)).toEqual([600, 30]); // even if the other is on the left
  });
});
