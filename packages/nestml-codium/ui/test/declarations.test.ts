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
        kernel K_g = exp(-t / tau_m)  # synaptic kernel
        inline I_syn pA = convolve(K_g, spikes) * 1 pA
        V_m' = -V_m / tau_m

    input:
        spikes <- spike
        I_stim pA <- continuous  # injected current

    update:
        V_m += 1 mV
`;

describe("declarations", () => {
  it("reads state, parameters and internals only", () => {
    expect(
      declarations(MODEL)
        .filter((d) => d.kind === "variable")
        .map((d) => [d.block, d.name]),
    ).toEqual([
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
      { label: "tau_m", kind: "variable", type: "variable", detail: "parameters: ms = 10 ms", boost: 99 },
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
    expect(variableCompletions(MODEL, "").map((c) => c.label)).toEqual([
      "V_m",
      "r",
      "tau_m",
      "a",
      "b",
      "h_x",
      "K_g",
      "I_syn",
      "spikes",
      "I_stim",
    ]);
  });
});

describe("input ports, kernels and inline expressions", () => {
  it("reads them as declarations of their own kind", () => {
    const found = declarations(MODEL).filter((d) => d.kind !== "variable");
    expect(found.map((d) => [d.block, d.kind, d.name])).toEqual([
      ["equations", "kernel", "K_g"],
      ["equations", "inline", "I_syn"],
      ["input", "input", "spikes"],
      ["input", "input", "I_stim"],
    ]);
  });

  it("describes each kind in the form it was written", () => {
    expect(describeVariable(MODEL, "K_g")).toBe("kernel: K_g = exp(-t / tau_m)\nsynaptic kernel");
    expect(describeVariable(MODEL, "I_syn")).toBe("inline: I_syn pA = convolve(K_g, spikes) * 1 pA");
    expect(describeVariable(MODEL, "spikes")).toBe("input: spikes <- spike");
    expect(describeVariable(MODEL, "I_stim")).toBe("input: I_stim pA <- continuous\ninjected current");
  });

  it("does not take a differential equation for a declaration", () => {
    expect(describeVariable(MODEL, "V_m")).toBe("state: V_m mV = -70 mV\nmembrane potential");
    expect(declarations(MODEL).filter((d) => d.block === "equations")).toHaveLength(2);
  });

  it("handles qualifiers, vectors, several kernels, primes, units like 1/ms and recordable", () => {
    const text = [
      "model m:",
      "    equations:",
      "        kernel g_in, g_ex = exp(-t / tau)",
      "        kernel g_NMDA' = g_NMDA$ - g_NMDA / tau,",
      "                         g_NMDA$' = -g_NMDA$ / tau",
      "        recordable inline I_h pA = -g * (V_m - E)",
      "        inline alpha 1/ms = 0.3 ms**-1 * x",
      "    input:",
      "        exc_spikes <- excitatory spike",
      "        ports[2] <- spike",
      "",
    ].join("\n");
    expect(describeVariable(text, "g_ex")).toBe("kernel: g_ex = exp(-t / tau)");
    expect(describeVariable(text, "g_NMDA")).toBe("kernel: g_NMDA = g_NMDA$ - g_NMDA / tau,");
    expect(describeVariable(text, "I_h")).toBe("inline: I_h pA = -g * (V_m - E)");
    expect(describeVariable(text, "alpha")).toBe("inline: alpha 1/ms = 0.3 ms**-1 * x");
    expect(describeVariable(text, "exc_spikes")).toBe("input: exc_spikes <- excitatory spike");
    expect(describeVariable(text, "ports")).toBe("input: ports <- spike");
  });

  it("completes them with a kind-specific type and detail", () => {
    const k = variableCompletions(MODEL, "K_");
    expect(k).toEqual([
      { label: "K_g", kind: "kernel", type: "function", detail: "kernel: = exp(-t / tau_m)", boost: 99 },
    ]);
    expect(variableCompletions(MODEL, "sp")[0]).toMatchObject({ type: "property", detail: "input: <- spike" });
    expect(variableCompletions(MODEL, "I_s")).toHaveLength(2);
  });

  it("can be limited to some kinds of names, for instance the input ports", () => {
    const ports = variableCompletions(MODEL, "", new Set(["input"]));
    expect(ports.map((c) => c.label)).toEqual(["spikes", "I_stim"]);
    expect(variableCompletions(MODEL, "K", new Set(["input"]))).toEqual([]);
  });
});
