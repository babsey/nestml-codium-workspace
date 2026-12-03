import { describe, expect, it } from "vitest";
import { ROW_H, blockHeight } from "../src/diagram-geometry";
import { layoutDiagram } from "../src/diagram-layout";
import type { Layout } from "../src/diagram-layout";
import { buildDiagram } from "../src/diagram-model";
import { IAF } from "./iaf";
import {
  diagram,
  layout,
  at,
  first,
  last,
  rowY,
  ends,
  gap,
  NEAR,
  FREE_NEAR,
  apart,
  owner,
  nearestUser,
} from "./diagram-layout-support";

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
