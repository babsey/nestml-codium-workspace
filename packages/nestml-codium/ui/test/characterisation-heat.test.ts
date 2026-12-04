// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { SPECS } from "../src/characterisation-chart";
import { chartCsv } from "../src/characterisation-export";
import { drawHeat, LEVELS, level, nearest, position, scaleOf, type Heat } from "../src/characterisation-heat";
import { STYLE_KEY } from "../src/characterisation-screen";
import { renderResult } from "../src/characterisation-view";
import { RESULT } from "./characterisation-fixtures";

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
};

describe("the shades", () => {
  it("run from the least to the most value, and the most is the last", () => {
    expect(level(0, 0, 20)).toBe(0);
    expect(level(20, 0, 20)).toBe(LEVELS - 1);
    expect(level(10, 0, 20)).toBe(4);
    expect(level(7, 7, 7)).toBe(LEVELS - 1); // all the same: one shade
  });
  it("find the cell that is nearest to a value", () => {
    expect(nearest([5, 10, 15], 11)).toBe(1);
    expect(nearest([-70, -55], -60)).toBe(1);
  });
});

describe("the scale", () => {
  it("is even when the values are of one size, with the least and the most as its ends", () => {
    const s = scaleOf([0, 10, 20, 15, 5]);
    expect(s).toEqual({ low: 0, high: 20, log: false });
    expect(position(10, s)).toBe(0.5);
    expect(scaleOf([0, 0, 40, 50]).log).toBe(false); // zeros are not the middle of the values
    expect(scaleOf([]).log).toBe(false);
  });
  it("is a logarithm when a few values are far above the rest, so that the rest is not flat", () => {
    const rates = [0, 0, 27, 40, 50, 270, 300, 310, 320, 10000, 10000, 10000];
    const s = scaleOf(rates);
    expect(s.log).toBe(true);
    expect(position(0, s)).toBe(0);
    expect(position(10000, s)).toBe(1);
    expect(position(300, s)).toBeGreaterThan(0.5); // on an even scale it would be 0.03: the first shade
    expect(position(40, s)).toBeGreaterThan(0.35);
    expect(level(300, s.low, s.high, true)).toBeGreaterThan(level(300, s.low, s.high));
    expect(position(30, s)).toBeLessThan(position(300, s)); // still rising with the value
  });
  it("is not a logarithm for values below zero, which it cannot take the logarithm of", () => {
    expect(scaleOf([-5, 1, 2, 5000]).log).toBe(false);
  });
});

describe("drawHeat", () => {
  it("is a cell for each pair, a different cell for none, the frame at the values of the model and a number in each cell", () => {
    const svg = drawHeat(heat, 460);
    expect(svg.querySelectorAll("rect.ch-cell")).toHaveLength(6);
    expect(svg.querySelectorAll("rect.ch-cell.none")).toHaveLength(1);
    expect(svg.querySelectorAll("rect.ch-cell-base")).toHaveLength(1);
    expect([...svg.querySelectorAll("text.ch-cell-label")].map((t) => t.textContent)).toEqual([
      "0",
      "10",
      "20",
      "–",
      "5",
      "15",
    ]);
    expect(svg.querySelector("rect.ch-cell.h-0")).not.toBeNull();
    expect(svg.querySelector("rect.ch-cell.h-8")).not.toBeNull();
    expect(svg.querySelector("title")?.textContent).toBe("V_th (mV) -70, tau_m (ms) 5: 0");
  });
  it("leaves the numbers out of cells that are too narrow, and does not draw cells that were not made", () => {
    const narrow = drawHeat(
      { ...heat, xs: Array.from({ length: 12 }, (_, i) => i), grid: [Array(12).fill(1)], ys: [1] },
      300,
    );
    expect(narrow.querySelectorAll("text.ch-cell-label")).toHaveLength(0);
    const partial = drawHeat({ ...heat, grid: [[1, 2, 3]] }, 460); // the second row was not reached
    expect(partial.querySelectorAll("rect.ch-cell")).toHaveLength(3);
  });
  it("gives its numbers to the export as a series for each value of the second parameter", () => {
    const csv = chartCsv(SPECS.get(drawHeat(heat, 460))!)
      .trim()
      .split("\n");
    expect(csv[0]).toBe("series,tau_m (ms),rate (Hz)");
    expect(csv).toContain("V_th (mV) = -70,5,0");
    expect(csv).toHaveLength(1 + 3 + 2); // no row for the cell that has none
  });
  it("puts a label with the names of the parameters for a screen reader", () => {
    expect(drawHeat(heat, 460).getAttribute("aria-label")).toBe("rate (Hz) for V_th (mV) and tau_m (ms)");
  });
});

describe("the scale under the screen", () => {
  it("says it is logarithmic when it is, and not otherwise", () => {
    const skewed = {
      ...RESULT.screen!,
      param2: "V_th",
      unit2: "mV",
      baseline2: -55,
      values2: [-70, -55],
      grid: [
        [10000, 300, 320],
        [0, 30, 280],
      ],
    };
    const note = (grid: object) =>
      renderResult({ ...RESULT, screen: { ...skewed, grid } as typeof skewed })[8].querySelectorAll(".ch-scale-note");
    expect(note(skewed.grid)).toHaveLength(2); // the heatmap and the plane
    expect(note(skewed.grid)[0].textContent).toContain("logarithmic");
    expect(
      note([
        [10, 20, 30],
        [0, 30, 300],
      ]),
    ).toHaveLength(0);
  });
});

describe("the choice between the curves and the heatmap", () => {
  const two = {
    ...RESULT.screen!,
    param2: "V_th",
    unit2: "mV",
    baseline2: -55,
    values2: [-70, -55, -40],
    grid: [
      [0, 10, 20],
      [0, 5, 15],
      [null, null, 8],
    ],
  };
  const screen = () => renderResult({ ...RESULT, screen: two })[8];
  beforeEach(() => localStorage.clear());

  it("shows the curves first and has a heatmap with a cell for each pair", () => {
    const s = screen();
    expect(s.querySelector<HTMLElement>(".ch-screen-curves")!.hidden).toBe(false);
    expect(s.querySelector<HTMLElement>(".ch-screen-heat")!.hidden).toBe(true);
    expect(s.querySelectorAll(".ch-screen-heat rect.ch-cell")).toHaveLength(9);
    expect(s.querySelector<HTMLElement>(".ch-screen-plane")!.hidden).toBe(true);
    expect(s.querySelectorAll(".ch-screen-plane rect.ch-hit")).toHaveLength(9);
    expect(s.querySelector(".ch-screen-plane .ch-heat-scale")?.textContent).toContain("20 rate (Hz)");
    expect(s.querySelector(".ch-heat-scale")?.textContent).toContain("20 rate (Hz)");
  });
  it("is switched by the buttons, and the choice is kept for the next drawing", () => {
    const s = screen();
    s.querySelector<HTMLButtonElement>("button[data-style='heat']")!.click();
    expect(s.querySelector<HTMLElement>(".ch-screen-heat")!.hidden).toBe(false);
    expect(s.querySelector<HTMLElement>(".ch-screen-curves")!.hidden).toBe(true);
    expect(s.querySelector("button[data-style='heat']")!.getAttribute("aria-pressed")).toBe("true");
    expect(localStorage.getItem(STYLE_KEY)).toBe("heat");
    expect(screen().querySelector<HTMLElement>(".ch-screen-heat")!.hidden).toBe(false);
  });
  it("has a third choice, the plane, and remembers it", () => {
    const s = screen();
    s.querySelector<HTMLButtonElement>("button[data-style='plane']")!.click();
    expect(s.querySelector<HTMLElement>(".ch-screen-plane")!.hidden).toBe(false);
    expect(s.querySelector<HTMLElement>(".ch-screen-heat")!.hidden).toBe(true);
    expect(localStorage.getItem(STYLE_KEY)).toBe("plane");
    expect(screen().querySelector<HTMLElement>(".ch-screen-plane")!.hidden).toBe(false);
  });
  it("has no choice for one parameter", () => {
    expect(renderResult(RESULT)[8].querySelector(".ch-styles")).toBeNull();
  });
});
