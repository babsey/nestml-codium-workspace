// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Characterisation } from "../src/api";
import { plotVariables, plottedVariables, traces } from "../src/characterisation-model";
import { VARIABLES_KEY, VariablePicker } from "../src/characterisation-variables";
import { renderResult } from "../src/characterisation-view";

const vars = ["V_m", "refr_t", "g_exc", "still", "w"];
const trace = (moving: string[]) => ({
  t: [0, 1, 2],
  series: Object.fromEntries(vars.map((n) => [n, moving.includes(n) ? [0, 1, 2] : [5, 5, 5]])),
  spikes: [],
});
const RESULT = {
  verdict: "ok",
  detail: null,
  findings: [],
  primary: "V_m",
  threshold: -55,
  variables: vars.map((name) => ({ name, unit: name === "V_m" ? "mV" : "" })),
  psp: [{ port: "s", weight: 1, at: 10, ...trace(["V_m", "refr_t"]) }],
  train: [{ port: "s", rate: 100, weight: 1, seed: 1, inputs: [], ...trace(["V_m", "g_exc"]) }],
  pulse: { amplitude: 1, start: 1, stop: 2, ...trace(["V_m", "w"]) },
  sweep: [],
  fi: null,
  current: null,
  notes: [],
  duration_s: 1,
  cached: false,
} as unknown as Characterisation;

describe("plotVariables with a choice", () => {
  const t = trace(["V_m", "refr_t", "g_exc"]);
  it("is the automatic choice without one: the main variable, then those that change", () => {
    expect(plotVariables(RESULT, t)).toEqual(["V_m", "refr_t", "g_exc"]);
    expect(plotVariables(RESULT, t, null)).toEqual(["V_m", "refr_t", "g_exc"]);
  });
  it("is the chosen variables in the order of the model, also one that stays constant, and not the main one if left out", () => {
    expect(plotVariables(RESULT, t, ["w", "still", "g_exc"])).toEqual(["g_exc", "still", "w"]);
    expect(plotVariables(RESULT, t, ["refr_t"])).toEqual(["refr_t"]);
  });
  it("ignores names the model does not have, and is automatic when none of the chosen is there", () => {
    expect(plotVariables(RESULT, t, ["nope", "V_m"])).toEqual(["V_m"]);
    expect(plotVariables(RESULT, t, ["nope", "other"])).toEqual(["V_m", "refr_t", "g_exc"]);
    expect(plotVariables(RESULT, t, [])).toEqual(["V_m", "refr_t", "g_exc"]);
  });
  it("lists the variables plotted in at least one trace, in the order of the model", () => {
    expect(traces(RESULT)).toHaveLength(3);
    expect(plottedVariables(RESULT, null)).toEqual(["V_m", "refr_t", "g_exc", "w"]);
    expect(plottedVariables(RESULT, ["still", "refr_t"])).toEqual(["refr_t", "still"]);
  });
});

describe("renderResult with a choice", () => {
  const labels = (selected: string[] | null) =>
    renderResult(RESULT, 460, null, selected)[0].querySelectorAll("svg.ch-chart").length;
  it("draws a chart for each chosen variable in the traces", () => {
    const yLabels = (selected: string[] | null) =>
      [...renderResult(RESULT, 460, null, selected)[0].querySelectorAll("svg.ch-chart")].map((s) =>
        s.getAttribute("aria-label"),
      );
    expect(yLabels(null)).toEqual(["V_m (mV) against t (ms)", "refr_t against t (ms)"]);
    expect(yLabels(["still"])).toEqual(["still against t (ms)"]);
    expect(labels(["V_m", "refr_t", "still", "w"])).toBe(4);
  });
});

describe("VariablePicker", () => {
  beforeEach(() => localStorage.clear());
  const boxes = (p: VariablePicker) => [...p.element.querySelectorAll<HTMLInputElement>("input[type=checkbox]")];
  const checked = (p: VariablePicker) =>
    boxes(p)
      .filter((b) => b.checked)
      .map((b) => b.nextSibling?.textContent);

  it("says the variables come when the model runs, before there is a result", () => {
    const picker = new VariablePicker(() => {});
    expect(picker.element.querySelector("summary")?.textContent).toBe("Variables");
    expect(picker.element.textContent).toContain("listed when it runs");
    expect(picker.selection).toBeNull();
  });

  it("lists every variable with its unit, those that are plotted checked, and says it is automatic", () => {
    const picker = new VariablePicker(() => {});
    picker.update(RESULT);
    expect(boxes(picker)).toHaveLength(5);
    expect(checked(picker)).toEqual(["V_m (mV)", "refr_t", "g_exc", "w"]);
    expect(picker.element.querySelector("summary")?.textContent).toBe("Variables (4 of 5, automatic)");
  });

  it("makes a choice of a click: what was plotted becomes the choice, the box is added or taken away, the chart is drawn again", () => {
    const changed = vi.fn();
    const picker = new VariablePicker(changed);
    picker.update(RESULT);
    const still = boxes(picker).find((b) => b.nextSibling?.textContent === "still")!;
    still.checked = true;
    still.dispatchEvent(new Event("change"));
    expect(picker.selection).toEqual(["V_m", "refr_t", "g_exc", "still", "w"]);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(JSON.parse(localStorage.getItem(VARIABLES_KEY)!)).toEqual(["V_m", "refr_t", "g_exc", "still", "w"]);
    expect(picker.element.querySelector("summary")?.textContent).toBe("Variables (5 of 5)"); // no longer automatic
  });

  it("goes back to the automatic choice when the last variable is unchecked, and by the Automatic button", () => {
    const picker = new VariablePicker(() => {});
    picker.update(RESULT);
    const click = (name: string, on: boolean) => {
      const box = boxes(picker).find((b) => b.nextSibling?.textContent?.startsWith(name))!;
      box.checked = on;
      box.dispatchEvent(new Event("change"));
    };
    for (const n of ["refr_t", "g_exc", "w"]) click(n, false);
    expect(picker.selection).toEqual(["V_m"]);
    click("V_m", false); // nothing left to plot
    expect(picker.selection).toBeNull();
    expect(localStorage.getItem(VARIABLES_KEY)).toBeNull();
    click("still", true);
    expect(picker.selection).not.toBeNull();
    picker.element.querySelector<HTMLButtonElement>("button.ch-var-auto")!.click();
    expect(picker.selection).toBeNull();
    expect(picker.element.querySelector<HTMLButtonElement>("button.ch-var-auto")!.disabled).toBe(true);
  });

  it("remembers the choice for the next page, and ignores what is stored when it is not a list of names", () => {
    localStorage.setItem(VARIABLES_KEY, JSON.stringify(["w", "V_m"]));
    expect(new VariablePicker(() => {}).selection).toEqual(["w", "V_m"]);
    localStorage.setItem(VARIABLES_KEY, "{not json");
    expect(new VariablePicker(() => {}).selection).toBeNull();
    localStorage.setItem(VARIABLES_KEY, JSON.stringify([1, 2]));
    expect(new VariablePicker(() => {}).selection).toBeNull();
  });

  it("does not rebuild the list when nothing it shows has changed (a click on a box must not be lost)", () => {
    const picker = new VariablePicker(() => {});
    picker.update(RESULT);
    const before = boxes(picker)[0];
    picker.update({ ...RESULT }); // a result that is still coming, asking again
    expect(boxes(picker)[0]).toBe(before);
  });

  it("writes names and units as text, never as markup", () => {
    const picker = new VariablePicker(() => {});
    picker.update({
      ...RESULT,
      variables: [{ name: "<img src=x onerror=alert(1)>", unit: "<b>" }],
    } as Characterisation);
    expect(picker.element.querySelector("img, b")).toBeNull();
    expect(picker.element.textContent).toContain("<img src=x onerror=alert(1)>");
  });
});
