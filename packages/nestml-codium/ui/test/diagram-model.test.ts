import { describe, expect, it } from "vitest";
import { buildDiagram } from "../src/diagram-model";
import { blocksOf, equationsOf, stepsOf } from "../src/model-structure";
import { IAF } from "./iaf";

const has = (d: ReturnType<typeof buildDiagram>, from: string, to: string) =>
  d.edges.find((e) => e.from === from && e.to === to);

describe("blocksOf", () => {
  it("finds the blocks with their lines and bodies", () => {
    const blocks = blocksOf(IAF);
    expect(blocks.map((b) => b.name)).toEqual(["state", "equations", "parameters", "input", "output", "update"]);
    expect(blocks[0].body.map((l) => l.text)).toEqual(["V_m mV = -70 mV", "refr_t ms = 0 ms"]);
    expect(blocks[5].line).toBe(blocks[5].body[0].n - 1);
  });
  it("ignores a docstring, comments and the model header", () => {
    const blocks = blocksOf(
      '"""\nstate:\n    x\n"""\nmodel m:\n    parameters:  # constants\n        a real = 1  # one\n',
    );
    expect(blocks.map((b) => b.name)).toEqual(["parameters"]);
    expect(blocks[0].body[0].text).toBe("a real = 1");
  });
  it("reads the argument of onReceive", () => {
    const [block] = blocksOf("model m:\n    onReceive(exc_spikes):\n        x += 1\n");
    expect(block).toMatchObject({ name: "onReceive", args: "exc_spikes" });
  });
});

describe("equationsOf", () => {
  it("reads kernels, inline expressions and ODEs", () => {
    const eqs = equationsOf(blocksOf(IAF));
    expect(eqs.map((e) => `${e.kind}:${e.name}`)).toEqual([
      "kernel:I_kernel_exc",
      "kernel:I_kernel_inh",
      "inline:I_syn",
      "ode:V_m'",
    ]);
    expect(eqs[3].expr).toBe("-(V_m - E_L) / tau_m + (I_syn + I_e + I_stim) / C_m");
  });
});

describe("stepsOf", () => {
  it("makes a step per if/else and keeps integrate_odes on its own", () => {
    const steps = stepsOf(blocksOf(IAF).find((b) => b.name === "update")!.body);
    expect(steps.map((s) => s.title)).toEqual(["if refr_t > 0 ms", "else", "if V_m >= V_th"]);
    expect(steps[1].desc).toEqual(["integrate_odes()"]);
    expect(steps[2].desc).toEqual(["refr_t = refr_T", "V_m = V_reset", "emit_spike()"]);
  });
  it("groups plain statements, not integrate_odes()", () => {
    const steps = stepsOf(
      blocksOf("model m:\n    update:\n        a = 1\n        b = 2\n        integrate_odes()\n        c = 3\n").find(
        (b) => b.name === "update",
      )!.body,
    );
    expect(steps.map((s) => [s.title, s.desc])).toEqual([
      ["a = 1", ["b = 2"]],
      ["integrate_odes()", []],
      ["c = 3", []],
    ]);
  });
});

const ON_CONDITION = `model m:
    state:
        V_m mV = -70 mV
        r ms = 0 ms
    parameters:
        V_th mV = -55 mV
        V_reset mV = -70 mV
        refr_T ms = 2 ms
    equations:
        V_m' = -V_m / 10 ms
    output:
        spike
    update:
        integrate_odes()
    onCondition(V_m >= V_th):
        V_m = V_reset
        r = refr_T
        emit_spike()
`;

describe("onCondition", () => {
  const d = buildDiagram(ON_CONDITION);
  it("is a box with its condition as the title, without the emit_spike() line", () => {
    expect(d.nodes.find((n) => n.id === "rx:0")).toMatchObject({
      kind: "update",
      title: "onCondition(V_m >= V_th)",
      desc: ["V_m = V_reset", "r = refr_T"],
    });
  });
  it("reads the state and the parameters its condition and body use", () => {
    expect(d.edges.find((e) => e.from === "state" && e.to === "rx:0")?.label).toBe("V_m, r"); // everything the block names
    expect(d.edges.find((e) => e.from === "params" && e.to === "rx:0")?.label).toBe("V_th, V_reset, refr_T");
  });
  it("writes the state it assigns", () => {
    expect(d.edges.find((e) => e.from === "rx:0" && e.to === "state")?.label).toBe("V_m, r");
  });
  it("sends the spike through an emit_spike() box to the output", () => {
    expect(d.nodes.find((n) => n.id === "emit:0")).toMatchObject({ kind: "emit", title: "emit_spike()" });
    expect(d.edges.find((e) => e.from === "rx:0" && e.to === "emit:0")).toBeTruthy();
    expect(d.edges.find((e) => e.from === "emit:0" && e.to === "out")?.label).toBe("spike");
  });
  it("is linked per variable in split mode", () => {
    const split = buildDiagram(ON_CONDITION, { split: true });
    const into = split.edges
      .filter((e) => e.to === "rx:0")
      .map((e) => e.from)
      .sort();
    expect(into).toEqual(["param:V_reset", "param:V_th", "param:refr_T", "state:V_m", "state:r"].sort());
    expect(
      split.edges
        .filter((e) => e.from === "rx:0" && e.to.startsWith("state:"))
        .map((e) => e.to)
        .sort(),
    ).toEqual(["state:V_m", "state:r"]);
  });
  it("reads a condition with parentheses and an onReceive block's input port", () => {
    const m = buildDiagram(
      "model m:\n    state:\n        a real = 0\n    input:\n        s <- spike\n    onCondition((a + 1) > 2):\n        a = 0\n    onReceive(s):\n        a += 1\n",
    );
    expect(m.nodes.find((n) => n.id === "rx:0")?.title).toBe("onCondition((a + 1) > 2)");
    expect(m.edges.find((e) => e.from === "in:s" && e.to === "rx:1")?.label).toBe("spikes");
    expect(m.edges.find((e) => e.from === "state" && e.to === "rx:1")?.label).toBe("a");
  });
});

describe("buildDiagram", () => {
  const d = buildDiagram(IAF);
  it("has a node per input, inline, ODE, update step, output, state and parameters", () => {
    expect(d.nodes.map((n) => n.id)).toEqual([
      "in:exc_spikes",
      "in:inh_spikes",
      "in:I_stim",
      "eq:I_syn",
      "eq:V_m'",
      "up:0",
      "up:1",
      "up:2",
      "emit:2",
      "out",
      "state",
      "params",
    ]);
  });
  it("feeds the equations from the inputs, the inline, the state and the parameters", () => {
    expect(has(d, "in:exc_spikes", "eq:I_syn")?.label).toBe("spikes");
    expect(has(d, "in:I_stim", "eq:V_m'")).toBeTruthy();
    expect(has(d, "eq:I_syn", "eq:V_m'")?.label).toBe("I_syn");
    expect(has(d, "state", "eq:V_m'")?.label).toBe("V_m");
    expect(has(d, "params", "eq:V_m'")?.label).toContain("E_L");
    expect(has(d, "params", "eq:I_syn")?.label).toBe("tau_syn_exc, tau_syn_inh"); // from the kernels it convolves with
  });
  it("lists the kernels an inline uses", () => {
    expect(d.nodes.find((n) => n.id === "eq:I_syn")!.desc).toEqual([
      "convolve(I_kernel_exc, exc_spikes) - convolve(I_kernel_inh, inh_spikes)",
      "kernel I_kernel_exc = exp(-t / tau_syn_exc)",
      "kernel I_kernel_inh = exp(-t / tau_syn_inh)",
    ]);
  });
  it("runs the update steps in order and integrates into the state", () => {
    expect(has(d, "up:0", "up:1")?.label).toBe("no");
    expect(has(d, "up:1", "up:2")?.label).toBe("");
    expect(has(d, "eq:V_m'", "up:1")?.label).toBe("d/dt");
    expect(has(d, "up:1", "state")?.label).toBe("V_m");
  });
  it("shows emit_spike() as a box of its own that leads to the output", () => {
    expect(d.nodes.find((n) => n.id === "emit:2")).toMatchObject({ kind: "emit", title: "emit_spike()" });
    expect(d.nodes.find((n) => n.id === "up:2")!.desc).toEqual(["refr_t = refr_T", "V_m = V_reset"]); // not listed twice
    expect(has(d, "up:2", "emit:2")?.label).toBe("yes");
    expect(has(d, "emit:2", "out")?.label).toBe("spike");
    expect(has(d, "up:2", "out")).toBeUndefined(); // the arrow leaves from emit_spike(), not from the if
  });
  it("links a plain emit_spike() step to the output too", () => {
    const plain = buildDiagram("model m:\n    output:\n        spike\n    update:\n        emit_spike()\n");
    expect(has(plain, "up:0", "out")?.label).toBe("spike");
  });
  it("writes the state back, uses the parameters and emits the spike", () => {
    expect(has(d, "up:2", "state")?.label).toBe("refr_t, V_m");
    expect(has(d, "params", "up:2")?.label).toBe("V_th, V_reset, refr_T");
  });
  describe("split into one box per variable", () => {
    const split = buildDiagram(IAF, { split: true });
    it("has a small box for every state variable and parameter, and none for the groups", () => {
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
      expect(split.nodes.find((n) => n.id === "param:V_th")).toMatchObject({
        kind: "params",
        title: "V_th",
        desc: ["-55 mV"],
      });
    });
    it("draws an arrow from each variable to exactly the boxes that use it", () => {
      const into = (to: string) => split.edges.filter((e) => e.to === to).map((e) => e.from);
      expect(into("eq:V_m'")).toEqual(
        expect.arrayContaining(["state:V_m", "param:E_L", "param:tau_m", "param:I_e", "param:C_m"]),
      );
      expect(into("eq:V_m'")).not.toContain("param:V_th");
      expect(into("up:2").sort()).toEqual(["param:V_reset", "param:V_th", "param:refr_T", "up:1"].sort());
      // the box says which variable it is: its arrows carry no label
      expect(split.edges.filter((e) => /^(state|param):/.test(e.from)).every((e) => e.label === "")).toBe(true);
    });
    it("writes each variable back with its own arrow", () => {
      const out = (from: string) =>
        split.edges.filter((e) => e.from === from && e.to.startsWith("state:")).map((e) => e.to);
      expect(out("up:1")).toEqual(["state:V_m"]); // integrate_odes() moves V_m
      expect(out("up:2").sort()).toEqual(["state:V_m", "state:refr_t"]);
      expect(out("up:0")).toEqual(["state:refr_t"]);
    });
  });
  it("is empty for text without blocks, and does not break on half-written code", () => {
    expect(buildDiagram("")).toEqual({ nodes: [], edges: [] });
    expect(() => buildDiagram("model m:\n    equations:\n        V_m' = \n    update:\n        if x")).not.toThrow();
  });
});
