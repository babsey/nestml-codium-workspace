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
  it("has a line for every box, with its title and text, in a shape that fits what it is", () => {
    const boxes = lines.filter((l) => /^ +n\d+[[(]/.test(l));
    expect(boxes).toHaveLength(d.nodes.filter((n) => n.kind !== "group").length);
    expect(text).toContain('n0[/"exc_spikes<br/>excitatory spike"/]'); // an input
    expect(text).toMatch(/\(\["emit_spike\(\)"\]\)/); // the spike, a stadium
    expect(text).toMatch(/\[\("state<br\/>/); // a cylinder
    expect(text).toContain("V_m' =");
  });
  it("draws a group as a subgraph with its members in it, the groups of the update block inside the update subgraph", () => {
    expect(lines.filter((l) => /^ *subgraph /.test(l))).toHaveLength(4);
    expect(lines.filter((l) => l.trim() === "end")).toHaveLength(4);
    const update = lines.findIndex((l) => l.includes('["update:"]'));
    expect(update).toBeGreaterThan(0);
    const members = lines.slice(
      update + 1,
      lines.findIndex((l, i) => i > update && l === "    end"),
    );
    expect(members.filter((l) => /^ {8}subgraph /.test(l))).toHaveLength(3); // if, else, if: one level in
    expect(members.some((l) => l.includes("emit_spike()"))).toBe(true);
    expect(text).toMatch(/style g\d+ fill:none/);
  });
  it("has a line for every arrow, with its label", () => {
    const arrows = lines.filter((l) => l.includes("-->"));
    expect(arrows).toHaveLength(d.edges.length);
    expect(arrows.some((l) => /n0 -->\|"spikes"\| n\d+/.test(l))).toBe(true);
    expect(arrows.some((l) => /n\d+ --> n\d+$/.test(l))).toBe(true); // one without a label
  });
  it("only joins boxes that are there", () => {
    const ids = new Set(lines.filter((l) => /^ +n\d+[[(]/.test(l)).map((l) => l.trim().match(/^n\d+/)![0]));
    for (const l of lines.filter((l) => l.includes("-->")))
      for (const id of l.match(/n\d+/g)!) expect(ids.has(id), l).toBe(true);
  });
  it("colours the boxes by kind", () => {
    expect(text).toMatch(/classDef eq fill:#efe6fb/);
    expect(text).toMatch(/classDef kernel fill:#f8e6f2/);
    expect(text).toContain("kernel I_kernel_exc<br/>exp(-t / tau_syn_exc)");
    expect(text).toMatch(/class n\d+(,n\d+)* update/);
  });
  it("is empty of boxes for an empty diagram", () => {
    expect(toMermaid({ nodes: [], edges: [], constraints: [] })).toBe("flowchart TB\n");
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
