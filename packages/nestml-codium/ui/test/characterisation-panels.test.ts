// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { workMs } from "../src/characterisation-estimate";
import { MAX_PANELS, ScreenPanels } from "../src/characterisation-panels";
import { renderScreen } from "../src/characterisation-screen";
import { PANEL, RESULT } from "./characterisation-fixtures";

const made = () => {
  const onCommit = vi.fn();
  const onStructure = vi.fn();
  const panels = new ScreenPanels(onCommit, onStructure);
  document.body.replaceChildren(panels.element);
  return { panels, onCommit, onStructure };
};
const names = (p: ScreenPanels, i: number) => [...p.fieldsOf(i).values()].map((f) => f.getAttribute("aria-label"));
const titles = () => [...document.querySelectorAll(".ch-panel-title")].map((t) => t.textContent);

describe("the panels of the screen", () => {
  beforeEach(() => document.body.replaceChildren());

  it("start as one panel that cannot be removed, with the fields of a screen", () => {
    const { panels } = made();
    expect(panels.count).toBe(1);
    expect(names(panels, 0)).toEqual([
      "Parameter",
      "Second parameter",
      "Values of the second",
      "Measure",
      "From (times the value)",
      "To (times the value)",
      "Values",
      "Current of the rate (pA)",
      "Run of each value (ms)",
    ]);
    expect(document.querySelector<HTMLElement>(".ch-panel-remove")!.hidden).toBe(true);
    expect(titles()).toEqual(["Panel 1"]);
  });

  it("get another panel for a parameter, which says so, and tell the tab that the structure changed", () => {
    const { panels, onStructure } = made();
    const pick = document.querySelector<HTMLInputElement>(".ch-panel-pick")!;
    pick.value = "V_th";
    document.querySelector<HTMLButtonElement>(".ch-panel-add")!.click();
    expect(panels.count).toBe(2);
    expect(onStructure).toHaveBeenCalledTimes(1);
    expect(pick.value).toBe(""); // ready for the next
    expect((panels.fieldsOf(1).get("screen_param") as HTMLInputElement).value).toBe("V_th");
    expect(titles()).toEqual(["Panel 1", "Panel 2: V_th"]);
    expect(panels.settings().screens).toHaveLength(2);
    expect(panels.settings().screens[1]).toMatchObject({ screen_param: "V_th" });
  });

  it("number the fields of the panels in their names, so that one can be told from another's", () => {
    const { panels } = made();
    panels.addFor("V_th");
    panels.addFor("");
    expect(names(panels, 0)[0]).toBe("Parameter");
    expect(names(panels, 1)[0]).toBe("Parameter, panel 2");
    expect(names(panels, 2)[6]).toBe("Values, panel 3");
    document.querySelectorAll<HTMLButtonElement>(".ch-panel-remove")[1].click(); // the second goes
    expect(panels.count).toBe(2);
    expect(names(panels, 1)[0]).toBe("Parameter, panel 2"); // the third is the second now
    expect(titles()).toEqual(["Panel 1", "Panel 2"]);
  });

  it("go away with their button, and the last one stays", () => {
    const { panels, onStructure } = made();
    panels.addFor("V_th");
    onStructure.mockClear();
    document.querySelectorAll<HTMLButtonElement>(".ch-panel-remove")[0].click();
    expect(panels.count).toBe(1);
    expect(onStructure).toHaveBeenCalledTimes(1);
    expect((panels.fieldsOf(0).get("screen_param") as HTMLInputElement).value).toBe("V_th"); // the right one is left
    expect(document.querySelector<HTMLElement>(".ch-panel-remove")!.hidden).toBe(true); // one left: nothing to remove
  });

  it("are limited in number, and the add button says so", () => {
    const { panels } = made();
    for (let i = 1; i < MAX_PANELS; i++) panels.addFor("tau_m");
    expect(panels.count).toBe(MAX_PANELS);
    expect(document.querySelector<HTMLButtonElement>(".ch-panel-add")!.disabled).toBe(true);
    panels.addFor("tau_m");
    expect(panels.count).toBe(MAX_PANELS);
  });

  it("have settings of their own, each read as the settings of a run are, with the panel named in an error", () => {
    const { panels } = made();
    panels.addFor("V_th");
    (panels.fieldsOf(0).get("screen_points") as HTMLInputElement).value = "5";
    (panels.fieldsOf(1).get("screen_points") as HTMLInputElement).value = "7";
    (panels.fieldsOf(1).get("screen_measure") as HTMLSelectElement).value = "onset";
    const { screens, error } = panels.settings();
    expect(error).toBeNull();
    expect(screens[0]).toMatchObject({ screen_points: 5 });
    expect(screens[1]).toMatchObject({ screen_points: 7, screen_measure: "onset", screen_param: "V_th" });
    // a number field with text it cannot read is empty with `badInput` (jsdom does not model it)
    const bad = panels.fieldsOf(1).get("screen_points") as HTMLInputElement;
    bad.value = "";
    Object.defineProperty(bad, "validity", { value: { badInput: true }, configurable: true });
    expect(panels.settings().error).toBe("Panel 2: Values must be a number");
  });

  it("tell the tab when a field is changed", () => {
    const { panels, onCommit } = made();
    const field = panels.fieldsOf(0).get("screen_points")!;
    field.dispatchEvent(new Event("change"));
    expect(onCommit).toHaveBeenCalledWith(field);
  });

  it("show what auto came to in each, offer the parameters of the model and title the panels by their parameter", () => {
    const { panels } = made();
    panels.addFor("V_th");
    const r = {
      ...RESULT,
      options: { ...RESULT.options!, screens: [{ screen_points: 3 }, { screen_points: 4 }] } as never,
      parameters: [
        { name: "tau_m", value: 10, unit: "ms" },
        { name: "V_th", value: -55, unit: "mV" },
      ],
      screen: [PANEL, { ...PANEL, param: "V_th", current: 480 }],
    };
    panels.fillPlaceholders(r);
    expect((panels.fieldsOf(0).get("screen_param") as HTMLInputElement).placeholder).toBe("auto: tau_m");
    expect((panels.fieldsOf(0).get("screen_current") as HTMLInputElement).placeholder).toBe("auto: 560");
    expect((panels.fieldsOf(1).get("screen_current") as HTMLInputElement).placeholder).toBe("auto: 480");
    expect((panels.fieldsOf(1).get("screen_points") as HTMLInputElement).placeholder).toBe("4");
    expect(titles()).toEqual(["Panel 1: tau_m", "Panel 2: V_th"]);
    const lists = [...document.querySelectorAll("datalist")];
    expect(lists.length).toBeGreaterThanOrEqual(3);
    for (const list of lists)
      expect([...list.querySelectorAll("option")].map((o) => o.textContent)).toEqual(["tau_m", "V_th"]);
    expect(new Set(lists.map((l) => l.id)).size).toBe(lists.length); // an id for each: no two lists share one
  });
});

describe("the figures of the panels", () => {
  const second = { ...PANEL, param: "V_th", unit: "mV", baseline: -55, values: [-70, -55], results: [0, 12] };
  const two = { ...RESULT, options: { ...RESULT.options!, screens: [{}, {}] } as never, screen: [PANEL, second] };

  it("are one block for each panel with its parameter, as soon as it is made", () => {
    const s = renderScreen(two, 460);
    const blocks = [...s.querySelectorAll(".ch-panel")];
    expect(blocks.map((b) => b.querySelector("h4")?.textContent)).toEqual(["1: tau_m", "2: V_th"]);
    expect(blocks[1].textContent).toContain("V_th from -70 to -55 mV");
    expect(s.querySelectorAll("svg.ch-chart").length).toBeGreaterThanOrEqual(2);
  });

  it("say Computing for a panel that is not there yet, and that the run was stopped when it was", () => {
    const part = { ...two, screen: [PANEL] };
    const running = renderScreen(part, 460, { stopped: false }).querySelectorAll(".ch-panel");
    expect(running[1].querySelector(".ch-wait")?.textContent).toBe("Computing…");
    expect(running[0].querySelector(".ch-wait")).toBeNull();
    const stopped = renderScreen(part, 460, { stopped: true }).querySelectorAll(".ch-panel");
    expect(stopped[1].querySelector(".ch-wait")?.textContent).toBe("Not made: the run was stopped.");
    expect(renderScreen(part, 460).querySelectorAll(".ch-panel")[1].textContent).toContain("has not been made");
  });

  it("have no heading for one panel, and the note of a panel that was stopped by its time limit", () => {
    expect(renderScreen(RESULT, 460).querySelector("h4")).toBeNull();
    const stopped = { ...two, screen: [PANEL, { ...second, incomplete: { done: 1, of: 2, after_s: 5 } }] };
    const blocks = renderScreen(stopped, 460).querySelectorAll(".ch-panel");
    expect(blocks[0].querySelector(".ch-limit")).toBeNull();
    expect(blocks[1].querySelector(".ch-limit")?.textContent).toContain("1 of 2 values are made");
  });

  it("are all counted by the estimate", () => {
    const one = { screen_points: 5, screen_duration: 100 };
    expect(workMs({ screens: [one] } as never, ["screen"])).toBe(500);
    expect(workMs({ screens: [one, { ...one, screen_param2: "V_th", screen_points2: 3 }] } as never, ["screen"])).toBe(
      500 + 1500,
    );
    expect(workMs({ screens: [{ screen_points: 2, screen_measure: "onset" }, one] } as never, ["screen"])).toBe(
      2 * 15 * 300 + 500,
    );
  });
});
