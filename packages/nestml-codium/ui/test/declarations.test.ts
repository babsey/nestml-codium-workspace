import { describe, expect, it } from "vitest";
import { declarations, describeVariable, variableCompletions } from "../src/declarations";

const MODEL = `model m:
    state:
        V_m mV = -70 mV  # membrane potential
        # the refractory counter
        r integer = 0

    parameters:
        tau_m ms = 10 ms @nest::name("tau")
        a, b real = 1.0

    internals:
        h_x real = 1 / tau_m

    equations:
        V_m' = -V_m / tau_m

    update:
        V_m += 1 mV
`;

describe("declarations", () => {
  it("reads state, parameters and internals only", () => {
    expect(declarations(MODEL).map((d) => [d.block, d.name])).toEqual([
      ["state", "V_m"],
      ["state", "r"],
      ["parameters", "tau_m"],
      ["parameters", "a"],
      ["parameters", "b"],
      ["internals", "h_x"],
    ]);
  });

  it("describes type, value and a trailing or preceding comment", () => {
    expect(describeVariable(MODEL, "V_m")).toBe("state: V_m mV = -70 mV\nmembrane potential");
    expect(describeVariable(MODEL, "r")).toBe("state: r integer = 0\nthe refractory counter");
    expect(describeVariable(MODEL, "tau_m")).toBe("parameters: tau_m ms = 10 ms");
    expect(describeVariable(MODEL, "b")).toBe("parameters: b real = 1.0");
    expect(describeVariable(MODEL, "h_x")).toBe("internals: h_x real = 1 / tau_m");
  });

  it("knows nothing about names that are not declared there", () => {
    expect(describeVariable(MODEL, "zzz")).toBeNull();
    expect(describeVariable(MODEL, "update")).toBeNull();
    expect(describeVariable(MODEL, "equations")).toBeNull();
  });

  it("stops at the end of a block and skips docstrings", () => {
    const text =
      '"""\nstate:\n    x real = 1\n"""\nmodel m:\n    update:\n        y real = 2\n    state:\n        z real = 3\n';
    expect(declarations(text).map((d) => d.name)).toEqual(["z"]);
  });

  it("handles a declaration without a value and a vector", () => {
    const text = "model m:\n    state:\n        v[3] real\n";
    expect(describeVariable(text, "v")).toBe("state: v real");
  });
});

describe("variableCompletions", () => {
  it("offers the model's variables for a prefix, with where they are declared", () => {
    expect(variableCompletions(MODEL, "ta")).toEqual([
      { label: "tau_m", type: "variable", detail: "parameters: ms = 10 ms", boost: 99 },
    ]);
    expect(variableCompletions(MODEL, "V").map((c) => c.label)).toEqual(["V_m"]);
    expect(variableCompletions(MODEL, "h_")[0].detail).toBe("internals: real = 1 / tau_m");
  });

  it("matches without regard to case, lists a name once and offers nothing for an unknown prefix", () => {
    expect(variableCompletions(MODEL, "v_M").map((c) => c.label)).toEqual(["V_m"]);
    const twice = "model m:\n    state:\n        x real = 1\n    parameters:\n        x real = 2\n";
    expect(variableCompletions(twice, "x")).toHaveLength(1);
    expect(variableCompletions(MODEL, "zzz")).toEqual([]);
    expect(variableCompletions("", "a")).toEqual([]);
  });

  it("offers every variable for an empty prefix", () => {
    expect(variableCompletions(MODEL, "").map((c) => c.label)).toEqual(["V_m", "r", "tau_m", "a", "b", "h_x"]);
  });
});
