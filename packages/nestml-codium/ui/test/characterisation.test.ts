// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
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
import { renderNoise, renderRamp, renderRateSweep, renderResult } from "../src/characterisation-view";
import { PANEL, RESULT } from "./characterisation-fixtures";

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
      "Excitatory and inhibitory trains together",
      "Output rate against input rate",
      "Response to pulse current injection",
      "Response to a current ramp",
      "Response to a noisy current",
      "f-I curve",
      "Parameter screen",
    ]);
    expect(parts[0].querySelectorAll("svg").length).toBeGreaterThanOrEqual(2); // V_m and refr_t
    expect(parts[4].querySelectorAll("svg.ch-chart").length).toBeGreaterThanOrEqual(3); // V_m, refr_t, the current
    expect(parts[7].querySelectorAll("svg.ch-chart")).toHaveLength(2); // the whole curve and the zoom on the onset
    expect(parts[7].querySelectorAll("circle")).toHaveLength(5 + 3); // a dot for each current of the curve, then of the zoom
    expect(parts[7].textContent).toContain("Near the rheobase: 3 currents, 1 pA apart, from 375 to 377 pA");
    expect(parts[0].querySelectorAll("line.ch-level")).toHaveLength(0); // the threshold is for the run that fires
    expect(parts[4].querySelectorAll("line.ch-level.threshold")).toHaveLength(1);
    expect(parts[4].querySelectorAll("line.ch-spike")).toHaveLength(2); // the output spikes of the pulse run
  });
  it("says why there is no figure when the model has no spike port or no current input", () => {
    const parts = renderResult({
      ...RESULT,
      psp: [],
      train: [],
      sweep: [],
      pulse: null,
      ramp: null,
      fi: null,
      screen: [],
      current: null,
    });
    expect(parts.map((p) => p.querySelector(".ch-empty")?.textContent)).toEqual([
      "The model has no spike input port.",
      "The model has no spike input port.",
      "The model has no spike input port.",
      "The model has no spike input port.",
      "The model has no current input, so a current cannot be injected.",
      "The model has no current input, so a current cannot be injected.",
      "The model has no current input, so a current cannot be injected.",
      "The model has no current input, so there is no f-I curve.",
      "The parameter screen has not been made.",
    ]);
  });
  it("draws the parameter screen: a point for each value, the value of the model marked, and says what is measured", () => {
    const screen = renderResult(RESULT)[8];
    expect(screen.querySelectorAll("svg.ch-chart")).toHaveLength(1);
    expect(screen.querySelectorAll("circle")).toHaveLength(3);
    expect(screen.querySelectorAll("line.ch-moment.arrival")).toHaveLength(1); // the value of the model
    expect(screen.textContent).toContain("tau_m from 5 to 15 ms (3 values, the model has 10), each 300 ms");
    expect(screen.textContent).toContain("output rate for a constant current of 560 pA");
  });
  it("leaves out the values that have no result and says so; a screen that could not be made says why", () => {
    const some = { ...PANEL, measure: "onset" as const, results: [null, 375, 300] };
    const parts = renderResult({ ...RESULT, screen: [some] })[8];
    expect(parts.querySelectorAll("circle")).toHaveLength(2);
    expect(parts.textContent).toContain("1 of the values have no onset (the neuron did not fire)");
    const none = {
      param: null,
      measure: "rate" as const,
      unit: null,
      values: [],
      results: [],
      message: "Nothing here.",
    };
    expect(renderResult({ ...RESULT, screen: [none] })[8].querySelector(".ch-empty")?.textContent).toBe(
      "Nothing here.",
    );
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
    const [, , , , , , , curve] = renderResult({ ...RESULT, fi });
    expect(curve.querySelectorAll("svg.ch-chart")).toHaveLength(1);
    expect(curve.textContent).not.toContain("Near the rheobase");
    expect(curve.textContent).not.toContain("did not fire");
  });
  it("says so when the neuron did not fire with any current that was tried", () => {
    const fi = { ...RESULT.fi!, fine: null, no_onset: true };
    const [, , , , , , , curve] = renderResult({ ...RESULT, fi });
    expect(curve.querySelector(".ch-note:last-of-type")?.textContent).toContain("did not fire with any current");
  });
  it("is told about it by the event that plans the curve", () => {
    const r = applyEvent(emptyResult(), {
      part: "fi_plan",
      data: { currents: [0, 1], duration: 50, fine: null, no_onset: true },
    });
    expect(r.fi?.no_onset).toBe(true);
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
      "Excitatory and inhibitory trains together",
      "Output rate against input rate",
      "Response to pulse current injection",
      "Response to a current ramp",
      "Response to a noisy current",
      "f-I curve",
      "Parameter screen",
    ]);
    expect(sections[0].querySelectorAll("svg.ch-chart").length).toBeGreaterThanOrEqual(1);
    for (const waiting of sections.slice(1)) {
      expect(waiting.querySelector(".ch-wait")?.textContent).toBe("Computing…");
      expect(waiting.querySelector("svg")).toBeNull();
    }
  });
  it("says that a section was not made when the run was stopped", () => {
    expect(some([], true)[5].querySelector(".ch-wait")?.textContent).toBe("Not made: the run was stopped.");
  });
  it("draws the f-I curve with the points it has, over the whole axis, and counts the currents done", () => {
    const r = emptyResult();
    applyEvent(r, { part: "meta", data: { primary: "V_m", variables: RESULT.variables, current: RESULT.current } });
    applyEvent(r, { part: "fi_plan", data: { currents: [0, 100, 200, 300], duration: 500, fine: null } });
    applyEvent(r, { part: "fi_point", data: { current: 0, rate: 0 } });
    applyEvent(r, { part: "fi_point", data: { current: 100, rate: 30 } });
    const arrived = new Set([
      "meta",
      "psp",
      "train",
      "mix",
      "sweep_plan",
      "pulse",
      "ramp",
      "noise",
      "notes",
      "fi_plan",
    ]);
    const curve = renderResult(r, 460, { arrived, stopped: false })[7];
    expect(curve.querySelectorAll("circle.ch-dot")).toHaveLength(2); // only the currents that are done
    expect(curve.querySelector(".ch-wait")?.textContent).toBe("Computing: 2 of 4 currents done…");
    const stopped = renderResult(r, 460, { arrived, stopped: true })[7];
    expect(stopped.textContent).toContain("Stopped: 2 of 4 currents done.");
    expect(stopped.querySelector(".ch-wait")).toBeNull();
  });
  it("is settled by the notes when the model has no current input: the pulse and the curve do not wait for ever", () => {
    const r = emptyResult();
    applyEvent(r, { part: "meta", data: { primary: "V_m", variables: RESULT.variables, current: null } });
    const sections = renderResult(r, 460, {
      arrived: new Set(["meta", "psp", "train", "mix", "notes"]),
      stopped: false,
    });
    expect(sections[3].querySelector(".ch-wait")?.textContent).toBe("Computing…"); // the sweep needs no current: it comes
    expect(sections[4].querySelector(".ch-wait")).toBeNull();
    expect(sections[4].querySelector(".ch-empty")?.textContent).toContain("no current input");
    expect(sections[5].querySelector(".ch-wait")).toBeNull();
    expect(sections[6].querySelector(".ch-wait")).toBeNull();
    expect(sections[7].querySelector(".ch-wait")).toBeNull();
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

describe("a regular train", () => {
  it("says it is regular, without a seed, and a result without a kind is a Poisson train", () => {
    const regular = { ...RESULT.train![0], kind: "regular" as const };
    const [, train] = renderResult({ ...RESULT, train: [regular] });
    expect(train.querySelector(".ch-note")?.textContent).toMatch(/^Regular train: \d+ spikes in/);
    const [, poisson] = renderResult(RESULT);
    expect(poisson.querySelector(".ch-note")?.textContent).toMatch(/^Poisson train \(seed \d+\)/);
  });
});

describe("the ramp section", () => {
  it("tells the top, the length and where the first spike came, with the traces and the current rising", () => {
    const s = renderRamp(RESULT, 460);
    expect(s.querySelector("h3")?.textContent).toBe("Response to a current ramp");
    expect(s.textContent).toContain("from 0 to 750 pA in 500 ms");
    expect(s.textContent).toContain("first spike at 420 pA");
    expect(s.querySelectorAll("svg.ch-chart").length).toBeGreaterThanOrEqual(3); // V_m, refr_t, the current
    expect(s.querySelectorAll("line.ch-spike")).toHaveLength(2);
  });
  it("says when the neuron did not fire", () => {
    const s = renderRamp({ ...RESULT, ramp: { ...RESULT.ramp!, first_spike_at: null, spikes: [] } }, 460);
    expect(s.textContent).toContain("the neuron did not fire");
  });
});

describe("a bursting train", () => {
  it("is named as one, with the burst it has (5 spikes 5 ms apart for a result that does not say)", () => {
    const bursting = { ...RESULT.train![0], kind: "bursting" as const };
    const note = (run: object) =>
      renderResult({ ...RESULT, train: [run as typeof bursting] })[1].querySelector(".ch-note")?.textContent;
    expect(note(bursting)).toMatch(/^Bursting train \(bursts of 5 spikes, 5 ms apart\): \d+ spikes in/);
    expect(note({ ...bursting, burst: { spikes: 8, gap: 2.5 } })).toMatch(
      /^Bursting train \(bursts of 8 spikes, 2.5 ms apart\): /,
    );
  });
});

describe("the noise section", () => {
  it("tells the mean, the noise, the seed and the rate it made, with the traces", () => {
    const s = renderNoise(RESULT, 460);
    expect(s.querySelector("h3")?.textContent).toBe("Response to a noisy current");
    expect(s.textContent).toContain("300 pA with Gaussian noise of 110 pA");
    expect(s.textContent).toContain("seed 1");
    expect(s.textContent).toContain("4 spikes, 8 Hz");
    expect(s.querySelectorAll("svg.ch-chart").length).toBeGreaterThanOrEqual(2);
    expect(s.querySelectorAll("line.ch-spike")).toHaveLength(4);
  });
  it("says it is an Ornstein-Uhlenbeck current, with its correlation time, when it is one", () => {
    const ou = { ...RESULT, noise: { ...RESULT.noise!, kind: "ou" as const, tau: 25 } };
    const text = renderNoise(ou, 460).textContent;
    expect(text).toContain("300 pA with Ornstein-Uhlenbeck noise of 110 pA (correlation time 25 ms, seed 1)");
    expect(text).not.toContain("Gaussian");
    expect(renderNoise(RESULT, 460).textContent).toContain("(a new value every 2 ms, seed 1)"); // no kind: white
  });
  it("says there is no current input when there is none", () => {
    expect(renderNoise({ ...RESULT, current: null }, 460).querySelector(".ch-empty")?.textContent).toContain(
      "no current input",
    );
  });
});
