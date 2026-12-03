import { describe, expect, it } from "vitest";
import { buildDiagram, owners } from "../src/diagram-model";
import { blocksOf, equationsOf } from "../src/model-structure";
import { IAF } from "./iaf";
import { has, into, outOf, node, rowOf } from "./diagram-model-support";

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

describe("the update block", () => {
  const d = buildDiagram(IAF);
  const block = node(d, "blk:update")!;
  it("is one box, with a row for every line of it, in the order of the code", () => {
    expect(block).toMatchObject({ kind: "block", title: "update:" });
    expect(block.rows!.map((r) => r.text)).toEqual([
      "if refr_t > 0 ms",
      "refr_t -= resolution()",
      "else",
      "integrate_odes()",
      "if V_m >= V_th",
      "refr_t = refr_T",
      "V_m = V_reset",
      "emit_spike()",
    ]);
    expect(block.rows!.map((r) => r.id)).toEqual(["up:0", "up:1", "up:2", "up:3", "up:4", "up:5", "up:6", "up:7"]);
  });
  it("nests the lines under their if or else, and marks the condition rows and emit_spike()", () => {
    expect(block.rows!.map((r) => r.depth)).toEqual([0, 1, 0, 1, 0, 1, 1, 1]);
    expect(block.rows!.map((r) => r.kind)).toEqual(["cond", "stmt", "cond", "stmt", "cond", "stmt", "stmt", "emit"]);
  });
  it("gives every row its line in the text, for a click", () => {
    const lines = block.rows!.map((r) => r.line!);
    expect(lines).toEqual([...lines].sort((a, b) => a - b));
    expect(new Set(lines).size).toBe(lines.length);
    expect(block.line).toBeLessThan(lines[0]);
  });
  it("has no box of its own for a line, and no frame", () => {
    expect(d.nodes.some((n) => n.id.startsWith("st:") || n.id.startsWith("grp:") || n.id.startsWith("emit:"))).toBe(
      false,
    );
    expect(d.nodes.filter((n) => n.kind === "block").map((n) => n.id)).toEqual(["blk:equations", "blk:update"]);
  });
  it("has the ends of the arrows at the rows: the ODEs at integrate_odes(), the spike at emit_spike()", () => {
    expect(has(d, "eq:V_m'", "up:3")?.label).toBe("d/dt");
    expect(outOf(d, "up:3")).toEqual(["V_m"]);
    expect(has(d, "up:7", "out")?.label).toBe("spike");
    expect(has(d, "eq:V_m'", "blk:update")).toBeUndefined(); // an arrow ends at a row, not at the box
  });
  it("hangs what an if as a whole uses and writes on its row: the parameters under it, the state its condition reads, the state it assigns", () => {
    expect(into(d, "up:4", "param")).toEqual(["V_reset", "V_th", "refr_T"]);
    expect(into(d, "up:4", "state")).toEqual(["V_m"]); // the condition
    expect(outOf(d, "up:4")).toEqual(["V_m", "refr_t"]);
    expect(outOf(d, "up:0")).toEqual(["refr_t"]);
    expect(into(d, "up:0", "state")).toEqual(["refr_t"]); // the condition of the first if
    expect(into(d, "up:2", "state")).toEqual([]); // an else reads nothing
    expect(outOf(d, "up:6")).toEqual([]); // not from the lines inside
  });
  it("draws no arrow from one row to the next: the rows already say the order", () => {
    const inside = d.edges.filter((e) => e.from.startsWith("up:") && e.to.startsWith("up:"));
    expect(inside).toEqual([]);
  });
  it("makes every statement a row of its own", () => {
    const m = buildDiagram(
      "model m:\n    state:\n        a real = 0\n    update:\n        a = 1\n        if a > 0:\n            a = 2\n        a = 3\n",
    );
    expect(node(m, "blk:update")!.rows!.map((r) => [r.text, r.depth])).toEqual([
      ["a = 1", 0],
      ["if a > 0", 0],
      ["a = 2", 1],
      ["a = 3", 0],
    ]);
  });
  it("shows a nested if inside an if as a row one level deeper", () => {
    const m = buildDiagram(
      "model m:\n    state:\n        a real = 0\n    update:\n        if a > 0:\n            if a > 1:\n                a = 2\n",
    );
    expect(node(m, "blk:update")!.rows!.map((r) => [r.text, r.depth, r.kind])).toEqual([
      ["if a > 0", 0, "cond"],
      ["if a > 1", 1, "cond"],
      ["a = 2", 2, "stmt"],
    ]);
  });
  it("links a plain emit_spike() among the statements to the output too", () => {
    const m = buildDiagram("model m:\n    output:\n        spike\n    update:\n        emit_spike()\n");
    expect(has(m, "up:0", "out")?.label).toBe("spike");
    expect(rowOf(m, "up:0")?.kind).toBe("emit");
  });
  it("shows up to 80 lines, and says how many more there are", () => {
    const lines = Array.from({ length: 83 }, (_, i) => `        s${i % 5} = ${i}`).join("\n");
    const long = buildDiagram(`model m:\n    state:\n        s0 real = 0\n    update:\n${lines}\n`);
    const rows = node(long, "blk:update")!.rows!;
    expect(rows).toHaveLength(81);
    expect(rows[80].text).toBe("… 3 more lines");
  });
  it("has no block when there is no update", () => {
    expect(buildDiagram("model m:\n    state:\n        a real = 0\n").nodes.some((n) => n.kind === "block")).toBe(
      false,
    );
  });
  it("orders the update block after the equations: the last equation comes before it", () => {
    expect(d.constraints).toEqual([{ from: "eq:V_m'", to: "blk:update" }]);
    const m = buildDiagram(
      "model m:\n    state:\n        a real = 0\n    equations:\n        inline x real = 1\n        a' = x\n    input:\n        s <- spike\n    update:\n        integrate_odes()\n    onReceive(s):\n        a += 1\n",
    );
    const pairs = m.constraints.map((c) => `${c.from}>${c.to}`);
    expect(pairs).toContain("eq:a'>blk:update");
    expect(pairs).toContain("eq:a'>blk:rx0");
    expect(pairs.some((p) => p.startsWith("eq:x>"))).toBe(false); // the inline leads to the ODE: only the ODE is the last
  });
  it("draws integrate_odes(a, b) from the ODEs it lists only, and integrate_odes() from all of them", () => {
    const m = buildDiagram(
      "model m:\n    state:\n        a real = 0\n        b real = 0\n        c real = 0\n    equations:\n        a' = 1\n        b' = 2\n        c' = 3\n    update:\n        integrate_odes(a, b)\n        integrate_odes()\n",
    );
    const into = (id: string) =>
      m.edges
        .filter((e) => e.to === id && e.label === "d/dt")
        .map((e) => e.from)
        .sort();
    expect(into("up:0")).toEqual(["eq:a'", "eq:b'"]);
    expect(into("up:1")).toEqual(["eq:a'", "eq:b'", "eq:c'"]);
    expect(outOf(m, "up:0")).toEqual(["a", "b"]);
  });
});

describe("owners", () => {
  it("says which node a row is in, and a node is its own owner", () => {
    const d = buildDiagram(IAF);
    const owner = owners(d);
    expect(owner.get("up:3")).toBe("blk:update");
    expect(owner.get("blk:update")).toBe("blk:update");
    expect(owner.get("eq:V_m'")).toBe("blk:equations"); // an equation is a row of the equations block
    expect(owner.get("in:exc_spikes")).toBe("blk:input");
    expect(owners(buildDiagram(IAF, { split: true })).get("in:exc_spikes")).toBe("in:exc_spikes");
    expect(owners(buildDiagram(IAF, { split: true })).get("eq:V_m'")).toBe("eq:V_m'"); // and a box of its own when split
    expect(owner.get("zz")).toBeUndefined();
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
  it("is a box of its own: its condition as the first row, then a row for each statement", () => {
    expect(node(d, "blk:rx0")).toMatchObject({ kind: "block", title: "" });
    expect(node(d, "blk:rx0")!.rows!.map((r) => [r.id, r.text, r.depth, r.kind])).toEqual([
      ["rx:0", "onCondition(V_m >= V_th)", 0, "cond"],
      ["rx:0:1", "V_m = V_reset", 1, "stmt"],
      ["rx:0:2", "r = refr_T", 1, "stmt"],
      ["rx:0:3", "emit_spike()", 1, "emit"],
    ]);
  });
  it("leads from its emit_spike() row to the output", () => {
    expect(has(d, "rx:0:3", "out")?.label).toBe("spike");
  });
  it("reads the state its condition uses and the parameters anywhere in it, and writes the state it assigns", () => {
    expect(into(d, "rx:0", "state")).toEqual(["V_m"]); // the header: the condition only
    expect(into(d, "rx:0", "param")).toEqual(["V_th"]);
    expect(outOf(d, "rx:0")).toEqual([]);
    // what leaves and enters is at the row of the line that does it
    expect(into(d, "rx:0:1", "param")).toEqual(["V_reset"]);
    expect(outOf(d, "rx:0:1")).toEqual(["V_m"]);
    expect(into(d, "rx:0:2", "param")).toEqual(["refr_T"]);
    expect(outOf(d, "rx:0:2")).toEqual(["r"]);
    expect(outOf(d, "rx:0:3")).toEqual([]);
  });
  it("is linked per variable in split mode", () => {
    const split = buildDiagram(ON_CONDITION, { split: true });
    expect(
      split.edges
        .filter((e) => e.to === "rx:0")
        .map((e) => e.from)
        .sort(),
    ).toEqual(["param:V_th", "state:V_m"].sort());
    expect(
      split.edges
        .filter((e) => e.from.startsWith("rx:0:") && e.to.startsWith("state:"))
        .map((e) => e.to)
        .sort(),
    ).toEqual(["state:V_m", "state:r"]);
  });
  it("reads a condition with parentheses and an onReceive block's input port", () => {
    const m = buildDiagram(
      "model m:\n    state:\n        a real = 0\n    input:\n        s <- spike\n    onCondition((a + 1) > 2):\n        a = 0\n    onReceive(s):\n        a += 1\n",
    );
    expect(rowOf(m, "rx:0")?.text).toBe("onCondition((a + 1) > 2)");
    expect(has(m, "in:s", "rx:1")?.label).toBe("spikes");
    expect(into(m, "rx:0", "state")).toEqual(["a"]);
    expect(outOf(m, "rx:1:1")).toEqual(["a"]);
  });
});
