// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import type { Characterisation } from "../src/api";
import { drawChart, extent, formatTick, niceTicks } from "../src/characterisation-chart";
import {
  MAX_EXTRA_PLOTS,
  applyEvent,
  emptyResult,
  fiProgress,
  plotVariables,
  readSettings,
  sweepProgress,
  unitOf,
  withUnit,
} from "../src/characterisation-model";
import { renderRateSweep, renderResult } from "../src/characterisation-view";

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

const RESULT: Characterisation = {
  verdict: "ok",
  detail: null,
  findings: [],
  model: "iaf",
  primary: "V_m",
  variables: [
    { name: "V_m", unit: "mV" },
    { name: "refr_t", unit: "ms" },
    { name: "still", unit: "" },
    { name: "a", unit: "" },
    { name: "b", unit: "" },
    { name: "c", unit: "" },
    { name: "d", unit: "" },
  ],
  threshold: -55,
  spike_ports: ["spikes"],
  current: { name: "I_stim", unit: "pA", via: "port" },
  psp: [
    {
      port: "spikes",
      weight: 30,
      at: 10,
      t: [0, 1, 2],
      series: { V_m: [-70, -69, -69.5], refr_t: [0, 0.5, 0] },
      spikes: [],
    },
  ],
  train: [
    {
      port: "spikes",
      effect: "excitatory",
      rate: 200,
      weight: 6.7,
      seed: 1,
      inputs: [5, 12, 30, 41, 77],
      t: [0, 50, 100],
      series: { V_m: [-70, -60, -66], refr_t: [0, 1, 0] },
      spikes: [44, 91],
    },
  ],
  sweep: [{ port: "spikes", weight: 6.7, duration: 1000, rates: [0, 200, 400], outputs: [0, 20, 80] }],
  pulse: {
    amplitude: 560,
    start: 50,
    stop: 150,
    t: [0, 100, 250],
    series: { V_m: [-70, -60, -70], refr_t: [0, 0, 2] },
    spikes: [80, 120],
  },
  fi: {
    currents: [0, 375, 376, 377, 750],
    rates: [0, 0, 16, 18, 110],
    duration: 500,
    fine: { onset: 375, step: 1, currents: [375, 376, 377], rates: [0, 16, 18] },
  },
  notes: [],
  duration_s: 3.1,
  cached: false,
};

describe("plotVariables", () => {
  const trace = (series: Record<string, number[]>) => ({ t: [0, 1, 2], series, spikes: [] });
  it("is the main variable first, then the ones that change", () => {
    expect(plotVariables(RESULT, trace({ V_m: [1, 2, 3], refr_t: [0, 1, 2], still: [5, 5, 5] }))).toEqual([
      "V_m",
      "refr_t",
    ]);
  });
  it("leaves out a variable that stays constant, and limits how many others there are", () => {
    const moving = Object.fromEntries(["a", "b", "c", "d", "refr_t"].map((n) => [n, [0, 1, 2]]));
    const names = plotVariables(RESULT, trace({ V_m: [1, 2, 3], ...moving, still: [1, 1, 1] }));
    expect(names).toHaveLength(1 + MAX_EXTRA_PLOTS);
    expect(names).not.toContain("still");
  });
  it("copes with a run that did not record the main variable", () => {
    expect(plotVariables(RESULT, trace({ refr_t: [0, 1, 2] }))).toEqual(["refr_t"]);
  });
});

describe("units", () => {
  it("are found by name and joined to it", () => {
    expect(unitOf(RESULT, "V_m")).toBe("mV");
    expect(unitOf(RESULT, "nope")).toBe("");
    expect(withUnit("V_m", "mV")).toBe("V_m (mV)");
    expect(withUnit("a", "")).toBe("a");
  });
});

describe("readSettings", () => {
  it("makes a number of each field, an empty field of an automatic setting null, and leaves other empty fields out", () => {
    const { options, error } = readSettings({ weight: "", pulse_amplitude: " 400 ", fi_points: "11", pulse_start: "" });
    expect(error).toBeNull();
    expect(options).toMatchObject({ weight: null, pulse_amplitude: 400, fi_points: 11, fi_max: null });
    expect("pulse_start" in options).toBe(false);
  });
  it("names the field that is not a number", () => {
    expect(readSettings({ weight: "abc" }).error).toBe("Spike weight must be a number");
    expect(readSettings({ step: "1e999" }).error).toBe("Time step must be a number");
  });
});

describe("renderResult", () => {
  it("is the three figures for a run that went well", () => {
    const parts = renderResult(RESULT);
    expect(parts.map((p) => p.querySelector("h3")?.textContent)).toEqual([
      "Synaptic response",
      "Response to a spike train",
      "Output rate against input rate",
      "Response to pulse current injection",
      "f-I curve",
    ]);
    expect(parts[0].querySelectorAll("svg").length).toBeGreaterThanOrEqual(2); // V_m and refr_t
    expect(parts[3].querySelectorAll("svg.ch-chart").length).toBeGreaterThanOrEqual(3); // V_m, refr_t, the current
    expect(parts[4].querySelectorAll("svg.ch-chart")).toHaveLength(2); // the whole curve and the zoom on the onset
    expect(parts[4].querySelectorAll("circle")).toHaveLength(5 + 3); // a dot for each current of the curve, then of the zoom
    expect(parts[4].textContent).toContain("Near the rheobase: 3 currents, 1 pA apart, from 375 to 377 pA");
    expect(parts[0].querySelectorAll("line.ch-level")).toHaveLength(0); // the threshold is for the run that fires
    expect(parts[3].querySelectorAll("line.ch-level.threshold")).toHaveLength(1);
    expect(parts[3].querySelectorAll("line.ch-spike")).toHaveLength(2); // the output spikes of the pulse run
  });
  it("says why there is no figure when the model has no spike port or no current input", () => {
    const parts = renderResult({ ...RESULT, psp: [], train: [], sweep: [], pulse: null, fi: null, current: null });
    expect(parts.map((p) => p.querySelector(".ch-empty")?.textContent)).toEqual([
      "The model has no spike input port.",
      "The model has no spike input port.",
      "The model has no spike input port.",
      "The model has no current input, so a current cannot be injected.",
      "The model has no current input, so there is no f-I curve.",
    ]);
  });
  it("shows the reason, as text, when the model cannot be simulated", () => {
    const [box] = renderResult({
      ...RESULT,
      verdict: "model_errors",
      detail: "<b>boom</b>",
      findings: [{ severity: "error", code: "X", message: "unit mismatch", line: 1, column: 0 } as never],
    });
    expect(box.textContent).toContain("NESTML reports errors in the model");
    expect(box.textContent).toContain("<b>boom</b>");
    expect(box.textContent).toContain("unit mismatch");
    expect(box.querySelector("b")).toBeNull();
  });
});

describe("the f-I curve without a fine segment", () => {
  it("is one chart", () => {
    const fi = { ...RESULT.fi!, fine: null };
    const [, , , , curve] = renderResult({ ...RESULT, fi });
    expect(curve.querySelectorAll("svg.ch-chart")).toHaveLength(1);
    expect(curve.textContent).not.toContain("Near the rheobase");
  });
});

describe("the spike train section", () => {
  const [, train] = renderResult(RESULT);
  it("tells the rate, the weight, the seed and what went in and out", () => {
    expect(train.querySelector("h3")?.textContent).toBe("Response to a spike train");
    expect(train.querySelector("h4")?.textContent).toBe("spikes · 200 Hz · weight 6.7");
    expect(train.textContent).toContain(
      "Poisson train (seed 1): 5 spikes in (marks at the bottom), 2 out (red marks), 20 Hz.",
    );
  });
  it("marks each input spike along the bottom of the membrane potential, and the neuron's own spikes along the top", () => {
    const first = train.querySelector("svg.ch-chart")!;
    expect(first.querySelectorAll("line.ch-input")).toHaveLength(5);
    expect(first.querySelectorAll("line.ch-spike")).toHaveLength(2);
    expect(first.querySelectorAll("line.ch-level.threshold")).toHaveLength(1);
    expect(train.querySelectorAll("svg.ch-chart")[1].querySelectorAll("line.ch-input")).toHaveLength(0); // the main plot only
  });
});

describe("applyEvent: the parts add up to the result", () => {
  const plan = { currents: [0, 100, 200], duration: 500, fine: { onset: 100, step: 1, currents: [100] } };
  it("takes the facts, the figures and the notes as they come, and ignores a stage", () => {
    const r = emptyResult();
    applyEvent(r, { part: "stage", data: "generating" });
    expect(r).toEqual(emptyResult());
    applyEvent(r, { part: "meta", data: { model: "m", primary: "V_m", threshold: -55 } });
    applyEvent(r, { part: "psp", data: RESULT.psp });
    applyEvent(r, { part: "train", data: RESULT.train });
    applyEvent(r, { part: "pulse", data: RESULT.pulse });
    applyEvent(r, { part: "notes", data: ["a"] });
    applyEvent(r, { part: "notes", data: ["b"] });
    expect(r).toMatchObject({ model: "m", primary: "V_m", threshold: -55, notes: ["a", "b"] });
    expect(r.psp).toBe(RESULT.psp);
    expect(r.pulse).toBe(RESULT.pulse);
  });
  it("makes the f-I curve a point at a time: a current that is not done has no rate", () => {
    const r = emptyResult();
    applyEvent(r, { part: "fi_plan", data: plan });
    expect(r.fi).toMatchObject({ currents: [0, 100, 200], rates: [null, null, null], duration: 500 });
    expect(r.fi!.fine!.rates).toEqual([null]);
    expect(fiProgress(r)).toEqual({ done: 0, total: 3 });
    applyEvent(r, { part: "fi_point", data: { current: 100, rate: 16 } });
    expect(r.fi!.rates).toEqual([null, 16, null]);
    expect(r.fi!.fine!.rates).toEqual([16]); // the segment follows the curve
    expect(fiProgress(r)).toEqual({ done: 1, total: 3 });
    applyEvent(r, { part: "fi_point", data: { current: 0, rate: 0 } });
    applyEvent(r, { part: "fi_point", data: { current: 200, rate: 90 } });
    expect(r.fi!.rates).toEqual([0, 16, 90]);
    expect(fiProgress(r)).toEqual({ done: 3, total: 3 });
  });
  it("takes a verdict that says the model cannot be simulated, and a result that was kept as a whole", () => {
    const r = emptyResult();
    applyEvent(r, { part: "verdict", data: { verdict: "cannot_simulate", detail: "x", findings: [] } });
    expect(r).toMatchObject({ verdict: "cannot_simulate", detail: "x" });
    applyEvent(r, { part: "full", data: RESULT });
    expect(r).toEqual(RESULT);
    expect(fiProgress(emptyResult())).toBeNull();
  });
});

describe("a result that is still coming", () => {
  const some = (parts: string[], stopped = false) => {
    const r = emptyResult();
    applyEvent(r, {
      part: "meta",
      data: { primary: "V_m", variables: RESULT.variables, threshold: -55, current: RESULT.current },
    });
    applyEvent(r, { part: "psp", data: RESULT.psp });
    return renderResult(r, 460, { arrived: new Set(["meta", "psp", ...parts]), stopped });
  };
  it("draws what has come and says 'Computing…' for the rest", () => {
    const sections = some([]);
    expect(sections.map((s) => s.querySelector("h3")?.textContent)).toEqual([
      "Synaptic response",
      "Response to a spike train",
      "Output rate against input rate",
      "Response to pulse current injection",
      "f-I curve",
    ]);
    expect(sections[0].querySelectorAll("svg.ch-chart").length).toBeGreaterThanOrEqual(1);
    for (const waiting of sections.slice(1)) {
      expect(waiting.querySelector(".ch-wait")?.textContent).toBe("Computing…");
      expect(waiting.querySelector("svg")).toBeNull();
    }
  });
  it("says that a section was not made when the run was stopped", () => {
    expect(some([], true)[4].querySelector(".ch-wait")?.textContent).toBe("Not made: the run was stopped.");
  });
  it("draws the f-I curve with the points it has, over the whole axis, and counts the currents done", () => {
    const r = emptyResult();
    applyEvent(r, { part: "meta", data: { primary: "V_m", variables: RESULT.variables, current: RESULT.current } });
    applyEvent(r, { part: "fi_plan", data: { currents: [0, 100, 200, 300], duration: 500, fine: null } });
    applyEvent(r, { part: "fi_point", data: { current: 0, rate: 0 } });
    applyEvent(r, { part: "fi_point", data: { current: 100, rate: 30 } });
    const arrived = new Set(["meta", "psp", "train", "sweep_plan", "pulse", "notes", "fi_plan"]);
    const curve = renderResult(r, 460, { arrived, stopped: false })[4];
    expect(curve.querySelectorAll("circle.ch-dot")).toHaveLength(2); // only the currents that are done
    expect(curve.querySelector(".ch-wait")?.textContent).toBe("Computing: 2 of 4 currents done…");
    const stopped = renderResult(r, 460, { arrived, stopped: true })[4];
    expect(stopped.textContent).toContain("Stopped: 2 of 4 currents done.");
    expect(stopped.querySelector(".ch-wait")).toBeNull();
  });
  it("is settled by the notes when the model has no current input: the pulse and the curve do not wait for ever", () => {
    const r = emptyResult();
    applyEvent(r, { part: "meta", data: { primary: "V_m", variables: RESULT.variables, current: null } });
    const sections = renderResult(r, 460, { arrived: new Set(["meta", "psp", "train", "notes"]), stopped: false });
    expect(sections[2].querySelector(".ch-wait")?.textContent).toBe("Computing…"); // the sweep needs no current: it comes
    expect(sections[3].querySelector(".ch-wait")).toBeNull();
    expect(sections[3].querySelector(".ch-empty")?.textContent).toContain("no current input");
    expect(sections[4].querySelector(".ch-wait")).toBeNull();
  });
});

describe("applyEvent and the rate sweep", () => {
  const plan = {
    duration: 1000,
    ports: [
      { port: "exc", weight: 5, rates: [0, 100, 200] },
      { port: "inh", weight: 2, rates: [0, 100, 200] },
    ],
  };
  it("makes a curve for each port, a point at a time, and counts the rates done", () => {
    const r = emptyResult();
    expect(sweepProgress(r)).toBeNull();
    applyEvent(r, { part: "sweep_plan", data: plan });
    expect(r.sweep).toHaveLength(2);
    expect(r.sweep![1]).toEqual({
      port: "inh",
      weight: 2,
      duration: 1000,
      rates: [0, 100, 200],
      outputs: [null, null, null],
    });
    expect(sweepProgress(r)).toEqual({ done: 0, total: 6 });
    applyEvent(r, { part: "sweep_point", data: { port: "inh", rate: 100, out: 12 } });
    expect(r.sweep![1].outputs).toEqual([null, 12, null]);
    expect(r.sweep![0].outputs).toEqual([null, null, null]);
    expect(sweepProgress(r)).toEqual({ done: 1, total: 6 });
  });
  it("is drawn with the points it has, over the whole axis, with the rate of the train marked", () => {
    const r = { ...emptyResult(), train: RESULT.train };
    applyEvent(r, {
      part: "sweep_plan",
      data: { duration: 1000, ports: [{ port: "spikes", weight: 6.7, rates: [0, 200, 400] }] },
    });
    applyEvent(r, { part: "sweep_point", data: { port: "spikes", rate: 0, out: 0 } });
    applyEvent(r, { part: "sweep_point", data: { port: "spikes", rate: 200, out: 42 } });
    const section = renderRateSweep(r, 460);
    expect(section.querySelector("h3")?.textContent).toBe("Output rate against input rate");
    expect(section.querySelector("h4")?.textContent).toBe("spikes · weight 6.7");
    expect(section.querySelectorAll("circle.ch-dot")).toHaveLength(2); // the rates that are done
    expect(section.querySelector(".ch-wait")?.textContent).toContain("Computing: 2 of 3 rates done…");
    expect(section.querySelectorAll("line.ch-moment.arrival")).toHaveLength(1); // the rate of the spike train
    expect(renderRateSweep(r, 460, true).textContent).toContain("Stopped: 2 of 3 rates done.");
    applyEvent(r, { part: "sweep_point", data: { port: "spikes", rate: 400, out: 100 } });
    const done = renderRateSweep(r, 460);
    expect(done.querySelectorAll("circle.ch-dot")).toHaveLength(3);
    expect(done.querySelector(".ch-wait")).toBeNull();
    expect(done.textContent).toContain(
      "Poisson trains of 3 rates from 0 to 400 Hz, each for 1000 ms, all with this weight.",
    );
  });
  it("says there is no spike port when the model has none", () => {
    expect(renderRateSweep({ ...emptyResult(), sweep: [] }).querySelector(".ch-empty")?.textContent).toBe(
      "The model has no spike input port.",
    );
  });
});

describe("an inhibitory port", () => {
  const inh = { ...RESULT.train![0], port: "spikes_inh", effect: "inhibitory" as const };
  it("is named as inhibitory in the spike train section", () => {
    const [, train] = renderResult({ ...RESULT, train: [RESULT.train![0], inh] });
    expect([...train.querySelectorAll("h4")].map((h) => h.textContent)).toEqual([
      "spikes · 200 Hz · weight 6.7",
      "spikes_inh · inhibitory · 200 Hz · weight 6.7",
    ]);
  });
  it("is not in the rate sweep, and when it is the only port the sweep says why it is empty", () => {
    const sweep = renderRateSweep({ ...RESULT, train: [inh], sweep: [] });
    expect(sweep.querySelector(".ch-empty")?.textContent).toBe(
      "The model has no excitatory spike port: the spikes of an inhibitory port cannot make the neuron fire.",
    );
    expect(renderRateSweep({ ...RESULT, train: [], sweep: [] }).querySelector(".ch-empty")?.textContent).toBe(
      "The model has no spike input port.",
    );
    const swept = renderRateSweep(RESULT); // one excitatory port: its curve only
    expect([...swept.querySelectorAll("h4")].map((h) => h.textContent)).toEqual(["spikes · weight 6.7"]);
  });
});
