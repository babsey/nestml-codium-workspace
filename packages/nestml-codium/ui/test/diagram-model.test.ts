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
  it("makes every statement a step of its own, in the order of the code", () => {
    const steps = stepsOf(
      blocksOf("model m:\n    update:\n        a = 1\n        b = 2\n        integrate_odes()\n        c = 3\n").find(
        (b) => b.name === "update",
      )!.body,
    );
    expect(steps.map((s) => [s.title, s.desc])).toEqual([
      ["a = 1", []],
      ["b = 2", []],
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

type Built = ReturnType<typeof buildDiagram>;
const node = (d: Built, id: string) => d.nodes.find((n) => n.id === id);

describe("onCondition", () => {
  const d = buildDiagram(ON_CONDITION);
  it("is a group: the condition as its first box, then a box for each statement", () => {
    expect(node(d, "grp:rx0")).toMatchObject({ kind: "group", title: "" });
    expect(node(d, "rx:0")).toMatchObject({ kind: "update", title: "onCondition(V_m >= V_th)", parent: "grp:rx0" });
    expect(["st:rx0:0", "st:rx0:1"].map((id) => node(d, id)?.title)).toEqual(["V_m = V_reset", "r = refr_T"]);
    expect(node(d, "emit:rx0")).toMatchObject({ kind: "emit", title: "emit_spike()", parent: "grp:rx0" });
  });
  it("leads from the condition through the statements, in order, to emit_spike() and the output", () => {
    expect(
      ["rx:0>st:rx0:0", "st:rx0:0>st:rx0:1", "st:rx0:1>emit:rx0", "emit:rx0>out"].every((k) =>
        has(d, ...(k.split(">") as [string, string])),
      ),
    ).toBe(true);
    expect(has(d, "emit:rx0", "out")?.label).toBe("spike");
  });
  it("reads the state its condition uses and the parameters anywhere in the group, and writes the state it assigns", () => {
    expect(has(d, "state", "rx:0")?.label).toBe("V_m");
    expect(has(d, "params", "rx:0")?.label).toBe("V_th, V_reset, refr_T");
    expect(has(d, "rx:0", "state")?.label).toBe("V_m, r");
  });
  it("is linked per variable in split mode", () => {
    const split = buildDiagram(ON_CONDITION, { split: true });
    expect(
      split.edges
        .filter((e) => e.to === "rx:0")
        .map((e) => e.from)
        .sort(),
    ).toEqual(["param:V_reset", "param:V_th", "param:refr_T", "state:V_m"].sort());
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
    expect(node(m, "rx:0")?.title).toBe("onCondition((a + 1) > 2)");
    expect(has(m, "in:s", "rx:1")?.label).toBe("spikes");
    expect(has(m, "state", "rx:0")?.label).toBe("a");
    expect(has(m, "rx:1", "state")?.label).toBe("a");
  });
});

describe("buildDiagram", () => {
  const d = buildDiagram(IAF);
  it("has a box for every input, kernel, inline, ODE, statement, the output, the state and the parameters, and frames for the groups", () => {
    expect(d.nodes.map((n) => n.id)).toEqual([
      "in:exc_spikes",
      "in:inh_spikes",
      "in:I_stim",
      "kernel:I_kernel_exc",
      "kernel:I_kernel_inh",
      "eq:I_syn",
      "eq:V_m'",
      "grp:update",
      "grp:0",
      "up:0",
      "st:0:0",
      "grp:1",
      "up:1",
      "st:1:0",
      "grp:2",
      "up:2",
      "st:2:0",
      "st:2:1",
      "emit:2",
      "out",
      "state",
      "params",
    ]);
  });
  it("puts the if and else in the update group, and the statements in the group of their if or else", () => {
    const parent = (id: string) => node(d, id)?.parent;
    expect(node(d, "grp:update")).toMatchObject({ kind: "group", title: "update:" });
    expect(["grp:0", "grp:1", "grp:2"].map(parent)).toEqual(["grp:update", "grp:update", "grp:update"]);
    expect(["up:0", "st:0:0"].map(parent)).toEqual(["grp:0", "grp:0"]);
    expect(["up:1", "st:1:0"].map(parent)).toEqual(["grp:1", "grp:1"]);
    expect(["up:2", "st:2:0", "st:2:1", "emit:2"].map(parent)).toEqual(["grp:2", "grp:2", "grp:2", "grp:2"]);
    expect(parent("eq:V_m'")).toBeUndefined(); // the equations are not in a group
  });
  it("has no box that is in a group that is not there", () => {
    const ids = new Set(d.nodes.map((n) => n.id));
    for (const n of d.nodes) if (n.parent) expect(ids.has(n.parent), n.id).toBe(true);
  });
  it("feeds the equations from the inputs, the inline, the state and the parameters", () => {
    expect(has(d, "in:exc_spikes", "eq:I_syn")?.label).toBe("spikes");
    expect(has(d, "in:I_stim", "eq:V_m'")).toBeTruthy();
    expect(has(d, "eq:I_syn", "eq:V_m'")?.label).toBe("I_syn");
    expect(has(d, "state", "eq:V_m'")?.label).toBe("V_m");
    expect(has(d, "params", "eq:V_m'")?.label).toContain("E_L");
    expect(has(d, "params", "eq:I_syn")).toBeUndefined(); // its time constants belong to the kernels
  });
  it("makes each kernel a box of its own, with its expression, and an inline a box with just its expression", () => {
    expect(node(d, "kernel:I_kernel_exc")).toMatchObject({
      kind: "kernel",
      title: "kernel I_kernel_exc",
      desc: ["exp(-t / tau_syn_exc)"],
    });
    expect(node(d, "eq:I_syn")!.desc).toEqual([
      "convolve(I_kernel_exc, exc_spikes) - convolve(I_kernel_inh, inh_spikes)",
    ]);
  });
  it("joins a kernel to the inline that convolves with it, and the time constants to the kernel", () => {
    expect(has(d, "kernel:I_kernel_exc", "eq:I_syn")?.label).toBe("convolve");
    expect(has(d, "params", "kernel:I_kernel_exc")?.label).toBe("tau_syn_exc");
    expect(has(d, "params", "kernel:I_kernel_inh")?.label).toBe("tau_syn_inh");
    expect(has(d, "kernel:I_kernel_exc", "eq:V_m'")).toBeUndefined(); // the ODE does not use it
  });
  it("runs the if, else and the next if in order, and through the body of each", () => {
    expect(has(d, "up:0", "up:1")?.label).toBe("no"); // the if is not taken: the else
    expect(has(d, "up:1", "up:2")?.label).toBe("");
    expect(has(d, "up:0", "st:0:0")?.label).toBe("yes");
    expect(has(d, "up:2", "st:2:0")?.label).toBe("yes");
    expect(has(d, "st:2:0", "st:2:1")).toBeTruthy();
    expect(has(d, "st:2:1", "emit:2")).toBeTruthy();
  });
  it("stacks every box of the update block in the order of the code: each one comes under the one before it", () => {
    expect(d.constraints).toEqual([
      { from: "up:0", to: "st:0:0" },
      { from: "st:0:0", to: "up:1" },
      { from: "up:1", to: "st:1:0" },
      { from: "st:1:0", to: "up:2" },
      { from: "up:2", to: "st:2:0" },
      { from: "st:2:0", to: "st:2:1" },
      { from: "st:2:1", to: "emit:2" },
    ]);
  });
  it("stacks the plain statements too, one box a line, with the groups where they are in the code", () => {
    const m = buildDiagram(
      "model m:\n    state:\n        a real = 0\n    update:\n        a = 1\n        if a > 0:\n            a = 2\n        a = 3\n",
    );
    expect(m.nodes.filter((n) => n.kind === "update").map((n) => n.title)).toEqual([
      "a = 1",
      "if a > 0",
      "a = 2",
      "a = 3",
    ]);
    expect(m.constraints.map((c) => `${c.from}>${c.to}`)).toEqual(["up:0>up:1", "up:1>st:1:0", "st:1:0>up:2"]);
  });
  it("feeds integrate_odes() from the ODEs, and moves their variables in the state", () => {
    expect(has(d, "eq:V_m'", "st:1:0")?.label).toBe("d/dt");
    expect(has(d, "st:1:0", "state")?.label).toBe("V_m");
  });
  it("hangs what a group reads and writes on its header: the condition reads the state, the group uses the parameters and writes the state", () => {
    expect(has(d, "state", "up:2")?.label).toBe("V_m"); // the condition of the if
    expect(has(d, "state", "up:1")).toBeUndefined(); // an else reads nothing
    expect(has(d, "params", "up:2")?.label).toBe("V_th, V_reset, refr_T");
    expect(has(d, "up:2", "state")?.label).toBe("refr_t, V_m");
    expect(has(d, "up:0", "state")?.label).toBe("refr_t");
    expect(d.edges.some((e) => e.from === "st:2:1" && e.to === "state")).toBe(false); // not from the statements inside
  });
  it("shows emit_spike() as a box of its own that leads to the output", () => {
    expect(node(d, "emit:2")).toMatchObject({ kind: "emit", title: "emit_spike()" });
    expect(has(d, "emit:2", "out")?.label).toBe("spike");
    expect(has(d, "up:2", "out")).toBeUndefined(); // the arrow leaves from emit_spike(), not from the if
  });
  it("links a plain emit_spike() step to the output too", () => {
    const plain = buildDiagram("model m:\n    output:\n        spike\n    update:\n        emit_spike()\n");
    expect(has(plain, "up:0", "out")?.label).toBe("spike");
    expect(node(plain, "grp:update")).toBeTruthy();
    expect(node(plain, "up:0")?.parent).toBe("grp:update");
  });
  it("shows up to twenty statements of a body, and says how many more there are", () => {
    const lines = Array.from({ length: 23 }, (_, i) => `            s${i} = ${i}`).join("\n");
    const long = buildDiagram(`model m:\n    state:\n        s0 real = 0\n    update:\n        if s0 > 1:\n${lines}\n`);
    const shown = long.nodes.filter((n) => n.id.startsWith("st:0:")).map((n) => n.title);
    expect(shown).toHaveLength(21);
    expect(shown[0]).toBe("s0 = 0");
    expect(shown[19]).toBe("s19 = 19");
    expect(shown[20]).toBe("… 3 more lines");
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
      expect(node(split, "param:V_th")).toMatchObject({ kind: "params", title: "V_th", desc: ["-55 mV"] });
    });
    it("draws an arrow from each variable to exactly the boxes that use it", () => {
      const into = (to: string) => split.edges.filter((e) => e.to === to).map((e) => e.from);
      expect(into("eq:V_m'")).toEqual(
        expect.arrayContaining(["state:V_m", "param:E_L", "param:tau_m", "param:I_e", "param:C_m"]),
      );
      expect(into("eq:V_m'")).not.toContain("param:V_th");
      expect(into("up:2").sort()).toEqual(["param:V_reset", "param:V_th", "param:refr_T", "state:V_m", "up:1"].sort());
      expect(split.edges.filter((e) => /^(state|param):/.test(e.from)).every((e) => e.label === "")).toBe(true);
    });
    it("writes each variable back with its own arrow", () => {
      const out = (from: string) =>
        split.edges
          .filter((e) => e.from === from && e.to.startsWith("state:"))
          .map((e) => e.to)
          .sort();
      expect(out("st:1:0")).toEqual(["state:V_m"]); // integrate_odes() moves V_m
      expect(out("up:2")).toEqual(["state:V_m", "state:refr_t"]);
      expect(out("up:0")).toEqual(["state:refr_t"]);
    });
  });
  it("is empty for text without blocks, and does not break on half-written code", () => {
    expect(buildDiagram("")).toEqual({ nodes: [], edges: [], constraints: [] });
    expect(() => buildDiagram("model m:\n    equations:\n        V_m' = \n    update:\n        if x")).not.toThrow();
  });
});
