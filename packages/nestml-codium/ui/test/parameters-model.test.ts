import { describe, expect, it } from "vitest";
import {
  formatNumber,
  invalidValue,
  parameterRows,
  stateRows,
  parseNumeric,
  sliderRange,
  withValue,
} from "../src/parameters-model";

const MODEL = `model m:
    state:
        V_m mV = -70 mV
    parameters:
        tau ms = 10 ms  # membrane time constant
        a, b real = 1.0
        g_L nS = 16.67 nS @heterogeneous
        E_th mV = E_L + 5 mV
        n integer = 3
        flag boolean
    update:
        V_m += 1 mV
`;

describe("parseNumeric", () => {
  it("reads a number with an optional unit", () => {
    expect(parseNumeric("-70 mV")).toEqual({ number: -70, unit: "mV" });
    expect(parseNumeric("3")).toEqual({ number: 3, unit: "" });
    expect(parseNumeric("1e-3 1/ms")).toEqual({ number: 0.001, unit: "1/ms" });
  });
  it("leaves expressions and words alone", () => {
    expect(parseNumeric("E_L + 5 mV")).toBeNull();
    expect(parseNumeric("10 ms * 2")).toBeNull();
    expect(parseNumeric("true")).toBeNull();
    expect(parseNumeric("")).toBeNull();
  });
});

describe("stateRows", () => {
  it("lists only the state block, edited like the parameters", () => {
    const rows = stateRows(MODEL);
    expect(rows.map((r) => r.name)).toEqual(["V_m"]);
    expect(rows[0]).toMatchObject({ type: "mV", number: -70, unit: "mV", editable: true, line: 2 });
    expect(stateRows("model m:\n    parameters:\n        a real = 1\n")).toEqual([]);
  });
});

describe("parameterRows", () => {
  it("lists only the parameters block, with number, unit and comment", () => {
    const rows = parameterRows(MODEL);
    expect(rows.map((r) => r.name)).toEqual(["tau", "a", "b", "g_L", "E_th", "n", "flag"]);
    expect(rows[0]).toMatchObject({ type: "ms", number: 10, unit: "ms", comment: "membrane time constant", line: 4 });
    expect(rows[5]).toMatchObject({ number: 3, integer: true, hadPoint: false });
    expect(rows[1]).toMatchObject({ hadPoint: true });
  });
  it("edits only a plain number that is alone on its line", () => {
    expect(parameterRows(MODEL).map((r) => r.editable)).toEqual([true, false, false, true, false, true, false]);
  });
});

describe("number text", () => {
  it("keeps an integer an integer and a float's point", () => {
    expect(formatNumber(5, true, false)).toBe("5");
    expect(formatNumber(5, false, true)).toBe("5.0");
    expect(formatNumber(5, false, false)).toBe("5");
    expect(formatNumber(0.25, false, true)).toBe("0.25");
  });
  it("gives a slider a range around the value", () => {
    expect(sliderRange(10, false)).toMatchObject({ min: 0, max: 20 });
    expect(sliderRange(-70, false)).toMatchObject({ min: -140, max: 140 });
    expect(sliderRange(3, true).step).toBe(1);
  });
});

describe("withValue", () => {
  it("keeps the name, the type, the decorator and the comment", () => {
    expect(withValue("        tau ms = 10 ms  # membrane time constant", "20 ms")).toBe(
      "        tau ms = 20 ms  # membrane time constant",
    );
    expect(withValue("        g_L nS = 16.67 nS @heterogeneous", "2 nS")).toBe("        g_L nS = 2 nS @heterogeneous");
  });
  it("refuses a line without a value and an invalid value", () => {
    expect(withValue("        flag boolean", "true")).toBeNull();
    expect(withValue("        tau ms = 10 ms", "1 ms # x")).toBeNull();
  });
});

describe("invalidValue", () => {
  it("rejects empty, commented, multi-line and very long values", () => {
    expect(invalidValue("  ")).not.toBeNull();
    expect(invalidValue("1 @x")).not.toBeNull();
    expect(invalidValue("1\n2")).not.toBeNull();
    expect(invalidValue("1".repeat(201))).not.toBeNull();
    expect(invalidValue("-70 mV")).toBeNull();
  });
});
