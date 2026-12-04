// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { drawHeat, type Heat } from "../src/characterisation-heat";
import { interpolate, PIXEL } from "../src/characterisation-plane";

const heat: Heat = {
  xs: [5, 10, 15],
  ys: [-70, -55],
  grid: [
    [0, 10, 20],
    [null, 5, 15],
  ],
  xLabel: "tau_m (ms)",
  yLabel: "V_th (mV)",
  zLabel: "rate (Hz)",
  base: [10, -55],
  smooth: true,
};

describe("interpolate", () => {
  const grid = [
    [0, 10],
    [20, 30],
  ];
  it("is the value at a point and the mean between points", () => {
    expect(interpolate(grid, 0, 0)).toBe(0);
    expect(interpolate(grid, 1, 1)).toBe(30);
    expect(interpolate(grid, 0.5, 0)).toBe(5);
    expect(interpolate(grid, 0.5, 0.5)).toBe(15);
  });
  it("holds the edge value outside the grid", () => {
    expect(interpolate(grid, -3, 0)).toBe(0);
    expect(interpolate(grid, 9, 9)).toBe(30);
  });
  it("is null near a point with no value, and ignores such a point between values", () => {
    const holes = [
      [0, 10],
      [null, 30],
    ];
    expect(interpolate(holes, 0, 1)).toBeNull();
    expect(interpolate(holes, 0.4, 0.6)).toBeNull(); // the nearest point is the one with no value
    expect(interpolate(holes, 0.6, 0.6)).not.toBeNull();
    expect(interpolate(holes, 0.5, 0.5)).toBeCloseTo(40 / 3);
  });
});

describe("drawHeat as a plane", () => {
  it("has squares with a growing opacity, none for no value, and a hit area with a title for each pair", () => {
    const svg = drawHeat(heat, 460);
    const squares = [...svg.querySelectorAll("rect.ch-px:not(.none)")];
    const opacities = squares.map((r) => Number(r.getAttribute("fill-opacity")));
    expect(squares.length).toBeGreaterThan(100);
    expect(Math.min(...opacities)).toBeGreaterThanOrEqual(0.1);
    expect(Math.max(...opacities)).toBeLessThanOrEqual(1);
    expect(new Set(opacities).size).toBeGreaterThan(9); // more than the nine shades of the cells
    expect(svg.querySelectorAll("rect.ch-px.none").length).toBeGreaterThan(0);
    expect(svg.querySelectorAll("rect.ch-hit")).toHaveLength(6);
    expect(svg.querySelector("rect.ch-cell")).toBeNull();
    expect(svg.querySelector("text.ch-cell-label")).toBeNull();
    expect(svg.querySelectorAll("rect.ch-cell-base")).toHaveLength(1);
    expect(svg.querySelector("rect.ch-hit title")?.textContent).toBe("V_th (mV) -70, tau_m (ms) 5: 0");
  });
  it("stays inside the plot and does not draw where a stopped screen did not reach", () => {
    const svg = drawHeat({ ...heat, grid: [[1, 2, 3]] }, 460);
    const bottom = Math.max(...[...svg.querySelectorAll("rect.ch-px")].map((r) => Number(r.getAttribute("y"))));
    const all = [...svg.querySelectorAll("rect.ch-px")].map((r) => Number(r.getAttribute("y")));
    expect(all.length).toBeGreaterThan(0);
    expect(bottom).toBeLessThan(8 + 2 * 26); // the second row (the upper one) is empty: only the lower half is drawn
    expect(Math.min(...all)).toBeGreaterThanOrEqual(8 + 26 - PIXEL);
  });
});
