import { describe, expect, it } from "vitest";
import { NODE_W, VAR_W, layoutDiagram, measure } from "../src/diagram-layout";
import type { Layout, Placed } from "../src/diagram-layout";
import { buildDiagram } from "../src/diagram-model";
import { route } from "../src/diagram-routes";
import { IAF } from "./iaf";
import { diagram, at, first, last, ends, gap, NEAR, apart, owner, nearestUser } from "./diagram-layout-support";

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
