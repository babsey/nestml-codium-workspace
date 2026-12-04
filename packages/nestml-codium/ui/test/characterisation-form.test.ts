// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fieldValue, fillPlaceholders, makeField, STEP_DELAY_MS, type Field } from "../src/characterisation-form";
import { applyEvent, emptyResult, readSettings, SETTINGS } from "../src/characterisation-model";
import { GENERAL_KEYS, GROUPS } from "../src/characterisation-groups";
import { renderResult } from "../src/characterisation-view";
import { PANEL, RESULT } from "./characterisation-fixtures";

const setting = (key: string) => SETTINGS.find((s) => s.key === key)!;

describe("the settings that are words", () => {
  it("are read as text, an empty one of the automatic kind as null, an empty choice not at all", () => {
    expect(readSettings({ screen_param: " tau_m ", screen_measure: "psp" }).options).toMatchObject({
      screen_param: "tau_m",
      screen_measure: "psp",
    });
    const empty = readSettings({ screen_param: "", screen_measure: "" }).options as Record<string, unknown>;
    expect(empty.screen_param).toBeNull();
    expect("screen_measure" in empty).toBe(false);
  });
  it("a number that is not one is still named", () => {
    expect(readSettings({ screen_from: "low" }).error).toBe("From (times the value) must be a number");
  });
});

describe("makeField", () => {
  it("makes a select for a choice and a text field with a list of names for a parameter", () => {
    const measure = makeField(setting("screen_measure"), () => {}).field;
    expect(measure).toBeInstanceOf(HTMLSelectElement);
    expect([...(measure as HTMLSelectElement).options].map((o) => o.value)).toEqual(["rate", "psp", "onset"]);
    const { label, field } = makeField(setting("screen_param"), () => {});
    expect((field as HTMLInputElement).getAttribute("list")).toBe(label.querySelector("datalist")?.id);
    expect(field.getAttribute("aria-label")).toBe("Parameter");
  });
  it("reports a change, and Enter", () => {
    const seen = vi.fn();
    const { field } = makeField(setting("screen_points"), seen);
    field.dispatchEvent(new Event("change"));
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
    expect(seen).toHaveBeenCalledTimes(2);
  });
});

describe("what auto came to", () => {
  it("is shown in the empty fields of the settings that can be left to the model", () => {
    const fields = new Map<string, Field>();
    const weight = makeField(setting("train_weight"), () => {});
    fields.set("train_weight", weight.field);
    fillPlaceholders(fields, { ...RESULT, options: { ...RESULT.options! } });
    expect((weight.field as HTMLInputElement).placeholder).toBe("auto: 6.7");
  });
});

it("the screen comes as one event for each panel, and a panel replaces the one before", () => {
  const r = emptyResult();
  applyEvent(r, { part: "screen", data: { index: 0, panel: PANEL } });
  expect(r.screen?.[0]?.values).toEqual([5, 10, 15]);
  applyEvent(r, { part: "screen", data: { index: 2, panel: { ...PANEL, values: [1] } } });
  expect(r.screen).toHaveLength(3);
  expect(r.screen?.[1]).toBeNull(); // not made yet
  expect(r.screen?.[2]?.values).toEqual([1]);
  applyEvent(r, { part: "screen", data: { index: 0, panel: { ...PANEL, values: [2] } } });
  expect(r.screen?.[0]?.values).toEqual([2]);
});

it("the facts of a run say how many panels the screen has now: a panel that was removed is dropped", () => {
  const r = emptyResult();
  applyEvent(r, { part: "screen", data: { index: 0, panel: PANEL } });
  applyEvent(r, { part: "screen", data: { index: 1, panel: { ...PANEL, param: "V_th" } } });
  expect(r.screen).toHaveLength(2);
  applyEvent(r, { part: "meta", data: { options: { ...RESULT.options!, screens: [{}] } } });
  expect(r.screen).toHaveLength(1);
  applyEvent(r, { part: "meta", data: { options: { ...RESULT.options!, screens: [{}, {}] } } });
  expect(r.screen).toHaveLength(1); // more panels asked for than made: nothing is made up
});

it("a figure that was stopped by its time budget says so, and the curve is not waiting for the rest", () => {
  const r = emptyResult();
  Object.assign(r, { ...RESULT, fi: { ...RESULT.fi!, rates: [0, null, null, null, null] } });
  applyEvent(r, { part: "limit", data: { part: "fi", after_s: 5.1, done: 1, of: 5 } as never });
  expect(r.limits?.fi).toEqual({ after_s: 5.1, done: 1, of: 5 });
  const fi = renderResult(r)[7];
  expect(fi.textContent).toContain("Stopped after 5.1 s, the time limit of a figure: 1 of 5 currents are made.");
  expect(fi.querySelector(".ch-wait")).toBeNull(); // it is not "Computing…"
  expect(renderResult(RESULT)[7].querySelector(".ch-limit")).toBeNull();
});

it("a screen that was stopped keeps its values and says so; the time limit is a setting of every figure", () => {
  const screen = { ...PANEL, values: [5, 10], results: [0, 20], incomplete: { done: 2, of: 3, after_s: 5 } };
  const section = renderResult({ ...RESULT, screen: [screen] })[8];
  expect(section.querySelectorAll("circle")).toHaveLength(2);
  expect(section.textContent).toContain("2 of 3 values are made");
  expect(GENERAL_KEYS).toContain("part_budget");
  expect(GENERAL_KEYS).toContain("run_budget");
});

it("the train kind is a choice from a list, with names, and is sent as a number", () => {
  const kind = setting("train_kind");
  const { field } = makeField(kind, () => {});
  expect([...(field as HTMLSelectElement).options].map((o) => [o.value, o.textContent])).toEqual([
    ["0", "Poisson"],
    ["1", "regular"],
    ["2", "bursting"],
  ]);
  expect(readSettings({ train_kind: "2" }).options).toMatchObject({ train_kind: 2 });
});

it("the burst of the bursting train is two settings of the train, whole spikes and a gap", () => {
  expect(readSettings({ burst_spikes: "8", burst_gap: "2.5" }).options).toMatchObject({
    burst_spikes: 8,
    burst_gap: 2.5,
  });
  expect(GROUPS.find((g) => g.id === "train")?.keys).toEqual(expect.arrayContaining(["burst_spikes", "burst_gap"]));
});

it("the kind of the noise is a choice from a list and its correlation time a number, both in the noise group", () => {
  const { field } = makeField(setting("noise_kind"), () => {});
  expect([...(field as HTMLSelectElement).options].map((o) => [o.value, o.textContent])).toEqual([
    ["0", "white (held 2 ms)"],
    ["1", "correlated (OU)"],
  ]);
  expect(readSettings({ noise_kind: "1", noise_tau: "25" }).options).toMatchObject({ noise_kind: 1, noise_tau: 25 });
  expect(GROUPS.find((g) => g.id === "noise")?.keys).toEqual(expect.arrayContaining(["noise_kind", "noise_tau"]));
});

describe("the screen of two parameters", () => {
  const two = {
    ...PANEL,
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
  it("is a curve for each value of the second parameter, with a legend, and says what the second parameter is", () => {
    const s = renderResult({ ...RESULT, screen: [two] })[8];
    expect(s.querySelectorAll("path.ch-line")).toHaveLength(3);
    expect(s.querySelectorAll("circle")).toHaveLength(3 + 3 + 1); // the values that have a result
    expect([...s.querySelectorAll(".ch-legend li")].map((li) => li.textContent)).toEqual([
      "V_th = -70 mV",
      "V_th = -55 mV",
      "V_th = -40 mV",
    ]);
    expect(s.querySelector("path.ch-line.fam-0")).not.toBeNull();
    expect(s.textContent).toContain("for each of 3 values of V_th (from -70 to -40 mV, the model has -55)");
    expect(s.textContent).toContain("2 of the values have no result");
  });
  it("has no legend for one parameter", () => {
    expect(renderResult(RESULT)[8].querySelector(".ch-legend")).toBeNull();
  });
  it("a grid that was stopped draws the rows it has", () => {
    const part = { ...two, values2: [-70], grid: [[0, 10, 20]], incomplete: { done: 3, of: 9, after_s: 5 } };
    const s = renderResult({ ...RESULT, screen: [part] })[8];
    expect(s.querySelectorAll("path.ch-line")).toHaveLength(1);
    expect(s.textContent).toContain("3 of 9 values are made");
  });
});

it("a figure that is made again forgets that an earlier run stopped it", () => {
  const r = emptyResult();
  applyEvent(r, { part: "limit", data: { part: "fi", after_s: 5, done: 3, of: 9 } as never });
  applyEvent(r, { part: "limit", data: { part: "sweep", after_s: 5, done: 3, of: 9 } as never });
  applyEvent(r, { part: "fi_plan", data: { currents: [0, 1], duration: 100, fine: null } as never });
  expect(r.limits?.fi).toBeUndefined();
  expect(r.limits?.sweep).toBeDefined(); // the others stay
  applyEvent(r, { part: "sweep_plan", data: { duration: 100, ports: [] } as never });
  expect(r.limits?.sweep).toBeUndefined();
});

describe("number fields of the settings", () => {
  const field = (key: string, commit = vi.fn()) => ({
    input: makeField(setting(key as never), commit).field as HTMLInputElement,
    commit,
  });

  it("are number inputs with the step of the setting; a name is typed in a text field", () => {
    expect([field("fi_points").input.type, field("fi_points").input.step]).toEqual(["number", "1"]);
    expect([field("train_rate").input.type, field("train_rate").input.step]).toEqual(["number", "any"]);
    expect([field("step").input.step, field("screen_from").input.step]).toEqual(["0.01", "0.1"]); // small values
    expect(field("screen_param").input.type).toBe("text");
  });

  it("say '?' for text a number field cannot read, so that it is not taken for empty", () => {
    const { input } = field("step");
    expect(fieldValue(input)).toBe("");
    Object.defineProperty(input, "validity", { value: { badInput: true }, configurable: true });
    expect(fieldValue(input)).toBe("?");
    expect(readSettings({ step: fieldValue(input) }).error).toBe("Time step must be a number");
  });

  it("commit a typed value at once, and one stepped with the arrows when the stepping stops", () => {
    vi.useFakeTimers();
    const { input, commit } = field("fi_points");
    input.dispatchEvent(new InputEvent("input"));
    input.dispatchEvent(new Event("change"));
    expect(commit).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 5; i++) {
      input.dispatchEvent(new Event("input")); // an arrow
      input.dispatchEvent(new Event("change"));
      vi.advanceTimersByTime(50);
    }
    expect(commit).toHaveBeenCalledTimes(1); // still stepping
    vi.advanceTimersByTime(STEP_DELAY_MS);
    expect(commit).toHaveBeenCalledTimes(2);
    input.dispatchEvent(new Event("input"));
    input.dispatchEvent(new Event("change"));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" })); // Enter does not wait
    expect(commit).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(STEP_DELAY_MS * 2);
    expect(commit).toHaveBeenCalledTimes(3);
    vi.useRealTimers();
  });
});
