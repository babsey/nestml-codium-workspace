import { describe, expect, it } from "vitest";
import { buildDiagram } from "../src/diagram-model";
import { escapeLabel, toMermaid } from "../src/diagram-mermaid";
import { IAF } from "./iaf";

const d = buildDiagram(IAF);
const text = toMermaid(d);
const lines = text.split("\n");

describe("toMermaid", () => {
  it("is a flowchart in the direction asked for", () => {
    expect(lines[0]).toBe("flowchart TB");
    expect(toMermaid(d, "LR").startsWith("flowchart LR\n")).toBe(true);
  });
  it("has a line for every box that is not a block, with its title and text, in a shape that fits what it is", () => {
    const boxes = lines.filter((l) => /^ {4}n\d+[[(]/.test(l));
    expect(boxes).toHaveLength(d.nodes.filter((n) => !n.rows).length);
    expect(toMermaid(buildDiagram(IAF, { split: true }))).toContain('n0[/"exc_spikes<br/>excitatory spike"/]'); // an input, when split
    expect(toMermaid(buildDiagram(IAF, { split: true }))).toMatch(/\(\["spike<br\/>output"\]\)/); // the output, a stadium, when split
    expect(toMermaid(buildDiagram(IAF, { split: true }))).toMatch(/\[\("V_m<br\/>/); // a cylinder, when split
    expect(text).toContain("V_m' =");
  });
  it("draws the update block as a subgraph with a box for each of its lines, stacked with invisible links; the equations too", () => {
    expect(lines.filter((l) => /^ *subgraph /.test(l))).toHaveLength(6);
    expect(lines.filter((l) => l.trim() === "end")).toHaveLength(6);
    expect(text).toMatch(/subgraph b\d+\["equations:"\]/);
    expect(lines.filter((l) => /^ {8}r\d+_\d+[[(]/.test(l))).toHaveLength(27); // 3 inputs, 1 output, 4 equations, 8 lines of the update block, 2 state, 9 parameters
    const start = lines.findIndex((l) => l.includes('["update:"]'));
    const members = lines.slice(
      start + 1,
      lines.findIndex((l, i) => i > start && l === "    end"),
    );
    expect(members[0].trim()).toBe("direction TB");
    expect(members.filter((l) => /^ {8}r\d+_\d+[[(]/.test(l))).toHaveLength(8); // a box for each line
    expect(members.filter((l) => l.includes("~~~"))).toHaveLength(7); // one under the other
    expect(members.some((l) => l.includes("<b>if V_m #gt;= V_th</b>"))).toBe(true); // a condition in bold
    expect(members.some((l) => l.includes('["emit_spike()"]'))).toBe(true); // emit_spike() like any other line
    expect(text).toMatch(/style b\d+ fill:#fff1e2,stroke:#e8a766/); // the update block is orange
    expect(text).toMatch(/style b\d+ fill:#eef5d6,stroke:#a8c45c/); // the equations yellow-green
    expect(text).toMatch(/style b\d+ fill:#dcf3ec,stroke:#7fc4ae/); // the state mint
    expect(text).toMatch(/style b\d+ fill:#fdf0cf,stroke:#dcb957/); // the parameters yellow
  });
  it("joins the lines of the block to the boxes, not the block itself", () => {
    expect(lines.some((l) => /r\d+_3 -->\|"d\/dt"\| r\d+_3$/.test(l))).toBe(true); // the ODE row to integrate_odes()
    expect(lines.some((l) => /r\d+_7 -->\|"spike"\| r\d+_0$/.test(l))).toBe(true); // emit_spike() to the output
  });
  it("has a line for every arrow, with its label", () => {
    const arrows = lines.filter((l) => l.includes("-->"));
    expect(arrows).toHaveLength(d.edges.length);
    expect(arrows.some((l) => /r0_0 -->\|"spikes"\| r\d+_\d+$/.test(l))).toBe(true); // an input to a line of the equations
    expect(arrows.some((l) => /r\d+_\d+ --> r\d+_\d+$/.test(l))).toBe(true); // one without a label
  });
  it("only joins boxes that are there", () => {
    const ids = new Set(
      lines.filter((l) => /^ +[nr]\d+(_\d+)?[[(]/.test(l)).map((l) => l.trim().match(/^[nr]\d+(_\d+)?/)![0]),
    );
    for (const l of lines.filter((l) => l.includes("-->")))
      for (const id of l.match(/\b[nr]\d+(?:_\d+)?\b/g)!) expect(ids.has(id), l).toBe(true);
  });
  it("colours the boxes by kind, emit_spike() like the other lines", () => {
    const split = toMermaid(buildDiagram(IAF, { split: true }));
    expect(split).toMatch(/classDef eq fill:#eef5d6/); // an equation box, when split
    expect(split).toMatch(/classDef kernel fill:#f8e6f2/);
    expect(split).toContain("kernel I_kernel_exc<br/>exp(-t / tau_syn_exc)");
    expect(text).not.toMatch(/classDef emit/);
    expect(text).toContain("kernel I_kernel_exc = exp(-t / tau_syn_exc)"); // a line of the equations, as written
  });
  it("is empty of boxes for an empty diagram", () => {
    expect(toMermaid({ nodes: [], edges: [], constraints: [] })).toBe("flowchart TB\n");
  });
  it("draws a handler as a subgraph of its own, its condition as the first line", () => {
    const m = toMermaid(
      buildDiagram(
        "model m:\n    state:\n        a real = 0\n    input:\n        s <- spike\n    onReceive(s):\n        a += 1\n",
      ),
    );
    expect(m).toMatch(/subgraph b\d+\[" "\]/); // a handler has no title bar
    expect(m).toMatch(/style b\d+ fill:#e3f5f8,stroke:#6fc3d1/); // and is cyan
    expect(m).toContain("<b>onReceive(s)</b>");
  });
});

describe("escapeLabel", () => {
  it("turns quotes and angle brackets into entity codes, so a label cannot break out of its quotes or add markup", () => {
    expect(escapeLabel('a "b" <c>')).toBe("a #quot;b#quot; #lt;c#gt;");
    expect(escapeLabel("x\ny")).toBe("x y");
  });
  it("cuts a long line", () => {
    expect(escapeLabel("a".repeat(100))).toHaveLength(48);
    expect(escapeLabel("a".repeat(100)).endsWith("…")).toBe(true);
  });
});
