// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { drawChart } from "../src/characterisation-chart";
import type { ChartSpec } from "../src/characterisation-chart";
import { addExports, chartCsv, chartSvg } from "../src/characterisation-export";

const spec: ChartSpec = {
  width: 400,
  height: 200,
  xLabel: "t (ms)",
  yLabel: "V_m (mV)",
  lines: [
    {
      points: [
        [0, -70],
        [1.5, -69.5],
      ],
      cls: "main",
      name: "V_m",
    },
  ],
  ticks: [12.5],
  marks: [10],
};

describe("chartCsv", () => {
  it("has a row for each point and for each spike, with the labels of the axes as header", () => {
    expect(chartCsv(spec).split("\n")).toEqual([
      "series,t (ms),V_m (mV)",
      "V_m,0,-70",
      "V_m,1.5,-69.5",
      "output spikes,12.5,",
      "input spikes,10,",
      "",
    ]);
  });
  it("quotes a field that holds a comma or a quote", () => {
    const odd = { ...spec, yLabel: 'a,"b"', ticks: [], marks: [] };
    expect(chartCsv(odd).split("\n")[0]).toBe('series,t (ms),"a,""b"""');
  });
});

describe("chartSvg", () => {
  it("is a file of its own: with a namespace, a size, a background and the style in each element", () => {
    const svg = drawChart(spec);
    document.body.append(svg);
    const text = chartSvg(svg);
    expect(text).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(text).toContain('width="400"');
    expect(text).toContain("<path");
    expect(text).toMatch(/<path[^>]*style="[^"]*fill:/);
    expect(text.indexOf("<rect")).toBeLessThan(text.indexOf("<path"));
  });
});

describe("addExports", () => {
  it("puts each chart in a box with an SVG and a CSV button, once", () => {
    const body = document.createElement("div");
    body.append(drawChart(spec), drawChart(spec));
    addExports(body, "psp");
    addExports(body, "psp");
    expect(body.querySelectorAll(".ch-chart-wrap").length).toBe(2);
    expect([...body.querySelectorAll(".ch-export-btn")].map((b) => b.textContent)).toEqual([
      "SVG",
      "CSV",
      "SVG",
      "CSV",
    ]);
    expect(body.querySelectorAll(".ch-chart-wrap > svg.ch-chart").length).toBe(2);
  });
});
