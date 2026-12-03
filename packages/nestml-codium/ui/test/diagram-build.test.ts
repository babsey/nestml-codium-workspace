import { describe, expect, it } from "vitest";
import { buildDiagram } from "../src/diagram-model";
import { IAF } from "./iaf";
import { has, into, node } from "./diagram-model-support";

describe("buildDiagram", () => {
  const d = buildDiagram(IAF);
  it("has a box for every input, one for all the equations, one for the update block, one for the output, the state and the parameters", () => {
    expect(d.nodes.map((n) => n.id)).toEqual([
      "blk:input",
      "blk:equations",
      "blk:update",
      "blk:output",
      "blk:state",
      "blk:params",
    ]);
  });
  it("makes the inputs one block, a row for each port as written", () => {
    const input = node(d, "blk:input")!;
    expect(input).toMatchObject({ kind: "input", title: "input:" });
    expect(input.rows!.map((r) => r.id)).toEqual(["in:exc_spikes", "in:inh_spikes", "in:I_stim"]);
    expect(input.rows![0].text).toMatch(/^exc_spikes <- /);
    const split = buildDiagram(IAF, { split: true }).nodes.filter((n) => n.kind === "input");
    expect(split).toHaveLength(3);
    expect(split[0].code).toMatch(/^exc_spikes <- /); // a box in code style when split
  });
  it("shows only the names of the inputs, the state and the parameters when the details are off", () => {
    const bare = buildDiagram(IAF, { details: false });
    expect(node(bare, "blk:input")!.rows!.map((r) => r.text)).toEqual(["exc_spikes", "inh_spikes", "I_stim"]);
    expect(node(bare, "blk:state")!.rows!.map((r) => r.text)).toEqual(["V_m", "refr_t"]);
    expect(node(bare, "blk:params")!.rows![0].text).toBe("C_m");
    expect(node(bare, "blk:equations")!.rows![0].text).toMatch(/^kernel /); // the equations keep their text
    const split = buildDiagram(IAF, { details: false, split: true });
    expect(node(split, "param:V_th")!.code).toBe("V_th");
    expect(node(split, "in:exc_spikes")!.code).toBe("exc_spikes");
    expect(node(split, "state:V_m")!.code).toBe("V_m");
    expect(node(buildDiagram(IAF), "blk:state")!.rows![0].text).toMatch(/^V_m mV = /); // on by default
  });
  it("makes the output one block with its lines as rows (the first is the end of the arrows), or a code box when split", () => {
    const out = node(d, "blk:output")!;
    expect(out).toMatchObject({ kind: "output", title: "output:" });
    expect(out.rows!.map((r) => [r.id, r.text])).toEqual([["out", "spike"]]);
    const split = node(buildDiagram(IAF, { split: true }), "out")!;
    expect(split).toMatchObject({ kind: "output", code: "spike" });
  });
  it("makes the state and the parameters one block each, a row for each variable as written", () => {
    const state = node(d, "blk:state")!;
    expect(state).toMatchObject({ kind: "state", title: "state:" });
    expect(state.rows!.map((r) => r.id)).toEqual(["state:V_m", "state:refr_t"]);
    expect(state.rows![0].text).toMatch(/^V_m mV = /);
    const params = node(d, "blk:params")!;
    expect(params).toMatchObject({ kind: "params", title: "parameters:" });
    expect(params.rows!.map((r) => r.id)).toContain("param:tau_syn_exc");
    expect(state.line).toBeLessThan(state.rows![0].line!);
  });
  it("makes the equations one box with a row for each, as written, in the order of the text", () => {
    const eq = node(d, "blk:equations")!;
    expect(eq).toMatchObject({ kind: "block", title: "equations:" });
    expect(eq.rows!.map((r) => r.id)).toEqual(["kernel:I_kernel_exc", "kernel:I_kernel_inh", "eq:I_syn", "eq:V_m'"]);
    expect(eq.rows!.map((r) => r.text)).toEqual([
      "kernel I_kernel_exc = exp(-t / tau_syn_exc)",
      "kernel I_kernel_inh = exp(-t / tau_syn_inh)",
      "inline I_syn pA = convolve(I_kernel_exc, exc_spikes) - convolve(I_kernel_inh, inh_spikes)",
      "V_m' = -(V_m - E_L) / tau_m + (I_syn + I_e + I_stim) / C_m",
    ]);
    expect(eq.rows!.every((r) => r.depth === 0 && r.kind === "stmt" && r.line !== null)).toBe(true);
    expect(eq.line).toBeLessThan(eq.rows![0].line!);
  });
  it("has the arrows of the equations at the rows, the same as when they are boxes", () => {
    expect(has(d, "kernel:I_kernel_exc", "eq:I_syn")?.label).toBe("convolve"); // between two rows of one box: not drawn, but in the graph
    expect(has(d, "param:tau_syn_exc", "kernel:I_kernel_exc")).toBeTruthy();
    expect(has(d, "in:exc_spikes", "eq:I_syn")?.label).toBe("spikes");
  });
  it("has no equations box when there are no equations", () => {
    expect(buildDiagram("model m:\n    state:\n        a real = 0\n").nodes.some((n) => n.id === "blk:equations")).toBe(
      false,
    );
  });
  it("feeds the equations from the inputs, the inline, the state and the parameters", () => {
    expect(has(d, "in:exc_spikes", "eq:I_syn")?.label).toBe("spikes");
    expect(has(d, "in:I_stim", "eq:V_m'")).toBeTruthy();
    expect(has(d, "eq:I_syn", "eq:V_m'")?.label).toBe("I_syn");
    expect(into(d, "eq:V_m'", "state")).toEqual(["V_m"]);
    expect(into(d, "eq:V_m'", "param")).toContain("E_L");
    expect(into(d, "eq:I_syn", "param")).toEqual([]); // its time constants belong to the kernels
  });
  it("makes each kernel, inline and ODE a box of its own when split, with its expression", () => {
    const split = buildDiagram(IAF, { split: true });
    expect(split.nodes.some((n) => n.id === "blk:equations")).toBe(false);
    expect(node(split, "kernel:I_kernel_exc")).toMatchObject({
      kind: "kernel",
      title: "kernel I_kernel_exc",
      desc: ["exp(-t / tau_syn_exc)"],
    });
    expect(node(split, "eq:I_syn")).toMatchObject({
      kind: "eq",
      title: "I_syn",
      desc: ["convolve(I_kernel_exc, exc_spikes) - convolve(I_kernel_inh, inh_spikes)"],
    });
    expect(node(split, "eq:V_m'")!.title).toBe("V_m' =");
    expect(node(split, "kernel:I_kernel_exc")!.code).toBe("kernel I_kernel_exc = exp(-t / tau_syn_exc)"); // the line as written
    expect(node(split, "eq:V_m'")!.code).toMatch(/^V_m' = -\(V_m - E_L\)/);
    const among = (g: typeof d) =>
      // the arrows between inputs, equations, update rows and output: the same either way
      g.edges
        .filter((e) => !/^(params|state|param:|state:)/.test(e.from) && !/^(state|state:)/.test(e.to))
        .map((e) => `${e.from}>${e.to}`);
    expect(among(split)).toEqual(among(d));
  });
  it("joins a kernel to the inline that convolves with it, and the time constants to the kernel", () => {
    expect(has(d, "kernel:I_kernel_exc", "eq:I_syn")?.label).toBe("convolve");
    expect(into(d, "kernel:I_kernel_exc", "param")).toEqual(["tau_syn_exc"]);
    expect(into(d, "kernel:I_kernel_inh", "param")).toEqual(["tau_syn_inh"]);
    expect(has(d, "kernel:I_kernel_exc", "eq:V_m'")).toBeUndefined(); // the ODE does not use it
  });
  describe("split into one box per variable", () => {
    const split = buildDiagram(IAF, { split: true });
    it("has a small box for every state variable and parameter, and none for the groups of them", () => {
      const small = split.nodes.filter((n) => n.small).map((n) => n.id);
      expect(small).toEqual([
        "state:V_m",
        "state:refr_t",
        "param:C_m",
        "param:tau_m",
        "param:tau_syn_exc",
        "param:tau_syn_inh",
        "param:E_L",
        "param:V_th",
        "param:V_reset",
        "param:refr_T",
        "param:I_e",
      ]);
      expect(split.nodes.some((n) => n.id === "state" || n.id === "params")).toBe(false);
      expect(node(split, "param:V_th")).toMatchObject({
        kind: "params",
        title: "V_th",
        desc: ["-55 mV"],
        code: "V_th mV = -55 mV",
      });
    });
    it("draws an arrow from each variable to exactly the rows and boxes that use it", () => {
      const into = (to: string) => split.edges.filter((e) => e.to === to).map((e) => e.from);
      expect(into("eq:V_m'")).toEqual(
        expect.arrayContaining(["state:V_m", "param:E_L", "param:tau_m", "param:I_e", "param:C_m"]),
      );
      expect(into("eq:V_m'")).not.toContain("param:V_th");
      expect(into("up:4").sort()).toEqual(["param:V_reset", "param:V_th", "param:refr_T", "state:V_m"].sort());
      expect(split.edges.filter((e) => /^(state|param):/.test(e.from)).every((e) => e.label === "")).toBe(true);
    });
    it("writes each variable back with its own arrow, from the row", () => {
      const out = (from: string) =>
        split.edges
          .filter((e) => e.from === from && e.to.startsWith("state:"))
          .map((e) => e.to)
          .sort();
      expect(out("up:3")).toEqual(["state:V_m"]); // integrate_odes() moves V_m
      expect(out("up:4")).toEqual(["state:V_m", "state:refr_t"]);
      expect(out("up:0")).toEqual(["state:refr_t"]);
    });
  });
  it("is empty for text without blocks, and does not break on half-written code", () => {
    expect(buildDiagram("")).toEqual({ nodes: [], edges: [], constraints: [], columns: true });
    expect(() => buildDiagram("model m:\n    equations:\n        V_m' = \n    update:\n        if x")).not.toThrow();
  });
});
