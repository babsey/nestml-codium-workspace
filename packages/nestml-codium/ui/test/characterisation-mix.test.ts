// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import type { MixRun } from "../src/api";
import { workMs } from "../src/characterisation-estimate";
import { ALL_PARTS, GROUP_PARTS, GROUPS, MARKER } from "../src/characterisation-groups";
import { MIX_TITLE, renderMix } from "../src/characterisation-mix";
import { applyEvent, autoValues, emptyResult, mixRun, readSettings, traces } from "../src/characterisation-model";
import { renderResult } from "../src/characterisation-view";
import { RESULT } from "./characterisation-fixtures";

const base = RESULT.train![0];
const MIX: MixRun = {
  t: base.t,
  series: base.series,
  spikes: [12.5, 40],
  duration: 500,
  seed: 3,
  rate: 4,
  ports: [
    { port: "exc_spikes", effect: "excitatory", rate: 100, weight: 2, inputs: [10, 30, 50] },
    { port: "inh_spikes", effect: "inhibitory", rate: 30, weight: 5, inputs: [20] },
  ],
};

describe("the mix of trains", () => {
  it("says each port with its rate, weight and spikes, the neuron's output, and has the traces with the threshold", () => {
    const s = renderMix({ ...RESULT, mix: MIX }, 460);
    expect(s.querySelector("h3")?.textContent).toBe(MIX_TITLE);
    const note = s.querySelector(".ch-note")?.textContent ?? "";
    expect(note).toContain("seed 3");
    expect(note).toContain("exc_spikes: 100 Hz, weight 2, 3 spikes");
    expect(note).toContain("inh_spikes (inhibitory): 30 Hz, weight 5, 1 spikes");
    expect(note).toContain("fired 2 times");
    expect(s.querySelectorAll("svg.ch-chart").length).toBeGreaterThanOrEqual(1);
    expect(s.querySelectorAll("line.ch-level.threshold")).toHaveLength(1);
  });
  it("says why there is none: the message of the server, or no spike port", () => {
    const msg = "The model has fewer than two spike input ports: there is no mix of trains to make.";
    expect(renderMix({ ...RESULT, mix: { message: msg } }).querySelector(".ch-empty")?.textContent).toBe(msg);
    expect(renderMix({ ...RESULT, mix: null }).querySelector(".ch-empty")?.textContent).toContain("no spike input");
  });
  it("is the third figure, after the train and before the sweep", () => {
    const titles = renderResult({ ...RESULT, mix: MIX }).map((p) => p.querySelector("h3")?.textContent);
    expect(titles.slice(0, 4)).toEqual([
      "Synaptic response",
      "Response to a spike train",
      MIX_TITLE,
      "Output rate against input rate",
    ]);
  });
  it("is a part that comes as one event, is in the variable picker's traces and fills the empty rate fields", () => {
    const r = emptyResult();
    applyEvent(r, { part: "mix", data: MIX });
    expect(mixRun(r)).toBe(MIX);
    expect(traces(r)).toContain(MIX);
    expect(autoValues(r)).toMatchObject({ mix_exc_rate: 100, mix_inh_rate: 30 });
    applyEvent(r, { part: "mix", data: { message: "none" } });
    expect(mixRun(r)).toBeNull();
    expect(traces(r)).toHaveLength(0);
  });
  it("has a group of its own in the synapse view, made again by a change of the train's settings, and by its own", () => {
    expect(GROUPS.map((g) => g.id).slice(0, 4)).toEqual(["psp", "train", "mix", "sweep"]);
    expect(GROUPS.find((g) => g.id === "mix")).toMatchObject({
      view: "synapse",
      keys: ["mix_exc_rate", "mix_inh_rate", "mix_duration", "mix_seed"],
    });
    expect(GROUP_PARTS.train).toContain("mix");
    expect(GROUP_PARTS.mix).toEqual(["mix"]);
    expect(MARKER.mix).toBe("mix");
    expect(ALL_PARTS).toContain("mix");
  });
  it("has its settings: rates that can be left to the model, a run and a seed", () => {
    expect(
      readSettings({ mix_exc_rate: "80", mix_inh_rate: "", mix_duration: "300", mix_seed: "4" }).options,
    ).toMatchObject({ mix_exc_rate: 80, mix_inh_rate: null, mix_duration: 300, mix_seed: 4 });
  });
  it("is counted in the estimate only for a model with two ports at least", () => {
    expect(workMs({}, ["mix"], 2)).toBe(500);
    expect(workMs({ mix_duration: 200 }, ["mix"], 3)).toBe(200);
    expect(workMs({}, ["mix"], 1)).toBe(0);
  });
});
