// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { highlightEdges } from "../src/diagram-svg";

const NS = "http://www.w3.org/2000/svg";
function edge(from: string, to: string): SVGGElement {
  const g = document.createElementNS(NS, "g");
  g.setAttribute("class", "dg-edge");
  g.dataset.from = from;
  g.dataset.to = to;
  g.append(document.createElementNS(NS, "path"));
  return g;
}

describe("highlightEdges", () => {
  const root = document.createElementNS(NS, "svg");
  const [a, b, c] = [edge("x", "y"), edge("y", "z"), edge("p", "q")];
  root.append(a, b, c);
  it("marks the arrows that leave the hovered box and those that enter it", () => {
    highlightEdges(root, new Set(["y"]));
    expect(b.classList.contains("out")).toBe(true);
    expect(a.classList.contains("in")).toBe(true);
    expect(a.classList.contains("out")).toBe(false);
    expect(c.classList.contains("out") || c.classList.contains("in")).toBe(false);
    expect(b.querySelector("path")!.getAttribute("marker-end")).toBe("url(#dg-head-hot)");
  });
  it("treats every row of a block as part of it", () => {
    highlightEdges(root, new Set(["x", "p"]));
    expect(a.classList.contains("out") && c.classList.contains("out")).toBe(true);
  });
  it("clears everything for an empty set", () => {
    highlightEdges(root, new Set());
    for (const g of [a, b, c]) {
      expect(g.classList.contains("out") || g.classList.contains("in")).toBe(false);
      expect(g.querySelector("path")!.getAttribute("marker-end")).toBe("url(#dg-head)");
    }
  });
});
