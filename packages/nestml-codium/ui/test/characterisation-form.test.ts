// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fillPlaceholders, makeField, type Field } from "../src/characterisation-form";
import { applyEvent, emptyResult, readSettings, SETTINGS } from "../src/characterisation-model";
import { RESULT } from "./characterisation-fixtures";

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
  it("names the parameter that was chosen and offers the parameters of the model", () => {
    const fields = new Map<string, Field>();
    const param = makeField(setting("screen_param"), () => {});
    const current = makeField(setting("screen_current"), () => {});
    document.body.append(param.label);
    fields.set("screen_param", param.field);
    fields.set("screen_current", current.field);
    const r = {
      ...RESULT,
      options: { ...RESULT.options! },
      parameters: [
        { name: "tau_m", value: 10, unit: "ms" },
        { name: "C_m", value: 250, unit: "pF" },
      ],
    };
    fillPlaceholders(fields, r);
    expect((param.field as HTMLInputElement).placeholder).toBe("auto: tau_m");
    expect((current.field as HTMLInputElement).placeholder).toBe("auto: 560");
    expect([...document.querySelectorAll("#ch-names-screen_param option")].map((o) => o.textContent)).toEqual([
      "tau_m",
      "C_m",
    ]);
    param.label.remove();
  });
});

it("the screen comes as one event and replaces the one before", () => {
  const r = emptyResult();
  applyEvent(r, { part: "screen", data: RESULT.screen as never });
  expect(r.screen?.values).toEqual([5, 10, 15]);
  applyEvent(r, { part: "screen", data: { ...RESULT.screen, values: [1] } as never });
  expect(r.screen?.values).toEqual([1]);
});
