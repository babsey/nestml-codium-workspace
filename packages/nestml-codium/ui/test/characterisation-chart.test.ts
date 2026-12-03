// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { drawChart, extent, formatTick, niceTicks } from "../src/characterisation-chart";

describe("formatTick", () => {
  it("is short and plain for ordinary sizes", () => {
    expect([0, 5, -70, 0.25, 1234.5678, 0.1 + 0.2].map(formatTick)).toEqual(["0", "5", "-70", "0.25", "1235", "0.3"]);
  });
  it("uses an exponent for very large and very small values, and is empty for a number that is not one", () => {
    expect(formatTick(1.5e6)).toBe("1.5e+6");
    expect(formatTick(2e-5)).toBe("2e-5");
    expect(formatTick(NaN)).toBe("");
  });
});

describe("extent", () => {
  it("widens the range a little so a line does not touch the frame", () => {
    const [lo, hi] = extent([0, 10]);
    expect(lo).toBeLessThan(0);
    expect(hi).toBeGreaterThan(10);
  });
  it("is never empty: one value, no values, or numbers that are not finite", () => {
    const [lo, hi] = extent([5, 5]);
    expect(hi).toBeGreaterThan(lo);
    expect(extent([])).toEqual([0, 1]);
    expect(extent([NaN, Infinity])).toEqual([0, 1]);
  });
});

describe("niceTicks", () => {
  it("are 1, 2 or 5 times a power of ten, inside the range", () => {
    expect(niceTicks(0, 100, 5)).toEqual([0, 20, 40, 60, 80, 100]);
    expect(niceTicks(-70, -55, 3)).toEqual([-70, -65, -60, -55]);
    for (const t of niceTicks(0.013, 0.071, 4)) expect(t >= 0.013 && t <= 0.071).toBe(true);
  });
  it("give one tick for an empty range", () => {
    expect(niceTicks(3, 3)).toEqual([3]);
  });
});

describe("drawChart", () => {
  const spec = {
    width: 400,
    height: 120,
    xLabel: "t (ms)",
    yLabel: "V_m (mV)",
    lines: [
      {
        points: [
          [0, -70],
          [10, -60],
          [20, -55],
        ] as [number, number][],
        cls: "main",
      },
    ],
    hlines: [{ y: -55, label: "V_th", cls: "threshold" }],
    ticks: [12, 18],
    vlines: [{ x: 5, cls: "arrival" }],
    bands: [{ from: 5, to: 15, cls: "pulse" }],
  };
  it("draws a path for each line, the level, the marks, the moment and the band", () => {
    const svg = drawChart(spec);
    expect(svg.querySelectorAll("path.ch-line")).toHaveLength(1);
    expect(svg.querySelectorAll("line.ch-level")).toHaveLength(1);
    expect(svg.querySelectorAll("line.ch-spike")).toHaveLength(2);
    expect(svg.querySelectorAll("line.ch-moment")).toHaveLength(1);
    expect(svg.querySelectorAll("rect.ch-band")).toHaveLength(1);
    expect(svg.getAttribute("viewBox")).toBe("0 0 400 120");
  });
  it("labels the axes and the level, and says in words what it shows", () => {
    const svg = drawChart(spec);
    const texts = [...svg.querySelectorAll("text")].map((t) => t.textContent);
    expect(texts).toContain("t (ms)");
    expect(texts).toContain("V_m (mV)");
    expect(texts).toContain("V_th");
    expect(svg.getAttribute("aria-label")).toBe("V_m (mV) against t (ms)");
  });
  it("draws the first and the last dot whole, on the edges of the plot, when the axis runs from the first to the last point", () => {
    const svg = drawChart({
      ...spec,
      dots: true,
      xDomain: [0, 20],
      lines: [
        {
          points: [
            [0, 1],
            [10, 2],
            [20, 3],
          ] as [number, number][],
          cls: "main",
        },
      ],
    });
    const frame = svg.querySelector("rect.ch-frame")!;
    const left = Number(frame.getAttribute("x"));
    const right = left + Number(frame.getAttribute("width"));
    const cx = [...svg.querySelectorAll("circle.ch-dot")].map((c) => Number(c.getAttribute("cx")));
    expect(cx[0]).toBeCloseTo(left);
    expect(cx[2]).toBeCloseTo(right);
    expect([...svg.querySelectorAll("circle.ch-dot")].every((c) => c.closest("g[clip-path]") === null)).toBe(true);
  });
  it("draws a dot for each point when asked", () => {
    expect(drawChart({ ...spec, dots: true }).querySelectorAll("circle")).toHaveLength(3);
  });
  it("puts names in as text, never as markup", () => {
    const svg = drawChart({ ...spec, yLabel: "<img src=x onerror=alert(1)>", xLabel: "<b>t</b>" });
    expect(svg.querySelector("img, b, script")).toBeNull();
    expect([...svg.querySelectorAll("text")].map((t) => t.textContent)).toContain("<img src=x onerror=alert(1)>");
  });
  it("does not break on a line with no points", () => {
    expect(() => drawChart({ ...spec, lines: [{ points: [], cls: "main" }] })).not.toThrow();
  });
});
