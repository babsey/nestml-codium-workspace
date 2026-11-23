import { describe, expect, it } from "vitest";
import { allows, categoryOf, contextAt, serverTypes, unitCanStandAt } from "../src/completion-context";
import { FALLBACK } from "../src/nestml-language";

/** The context at the `|` of a snippet. */
function at(snippet: string) {
  const pos = snippet.indexOf("|");
  return contextAt(snippet.replace("|", ""), pos, FALLBACK);
}
const name = (snippet: string) => at(snippet).name;
const MODEL = "model m:\n";
const STATE = `${MODEL}    state:\n`;
const INPUT = `${MODEL}    input:\n`;
const EQUATIONS = `${MODEL}    equations:\n`;
const UPDATE = `${MODEL}    update:\n`;

describe("where blocks go", () => {
  it("offers block names at the start of a line in the model and at the top, nothing else", () => {
    expect(name("|")).toBe("block");
    expect(name("mod|")).toBe("block");
    expect(name(`${MODEL}    |`)).toBe("block");
    expect(name(`${MODEL}    sta|`)).toBe("block");
    expect(name(`${STATE}        x real = 1\n    |`)).toBe("block"); // back at the model's indentation
    expect(at(`${MODEL}    |`).categories).toEqual(new Set(["block"]));
  });

  it("offers nothing after `model` while its name is typed", () => {
    expect(name("model |")).toBe("none");
  });
});

describe("declarations in state, parameters and internals", () => {
  it("offers nothing where a new name is typed", () => {
    expect(name(`${STATE}        |`)).toBe("none");
    expect(name(`${STATE}        V_|`)).toBe("none");
    expect(name(`${STATE}        a, |`)).toBe("none");
  });

  it("offers types and units after the name", () => {
    for (const snippet of [
      `${STATE}        V_m |`,
      `${STATE}        V_m m|`,
      `${STATE}        a, b |`,
      `${STATE}        v[3] |`,
    ]) {
      expect(name(snippet), snippet).toBe("type");
    }
    expect(at(`${STATE}        V_m |`).categories).toEqual(new Set(["type", "unit"]));
  });

  it("offers nothing where the `=` is expected", () => {
    expect(name(`${STATE}        V_m mV |`)).toBe("none");
  });

  it("offers an expression after `=`, and units after a number", () => {
    expect(name(`${STATE}        V_m mV = |`)).toBe("expression");
    expect(name(`${STATE}        V_m mV = -70 |`)).toBe("unit");
    expect(name(`${STATE}        V_m mV = -70 m|`)).toBe("unit");
    expect(name(`${STATE}        x real = 1.5e-3 |`)).toBe("unit");
    expect(at(`${STATE}        V_m mV = 10 |`).words).toContain("step");
  });
});

describe("units after a number or an operator", () => {
  it("allows units after `*` or `/` when a number or a unit stands to the left", () => {
    const c = at(`${UPDATE}        r = 5 mV / |`);
    expect(c.name).toBe("expression");
    expect(c.categories.has("unit")).toBe(true);
    expect(at(`${UPDATE}        r = 1 / |`).categories.has("unit")).toBe(true);
    expect(at(`${UPDATE}        r = x * |`).categories.has("unit")).toBe(false); // x is no unit
    expect(at(`${UPDATE}        r = V_m / |`).categories.has("unit")).toBe(false);
  });

  it("does not take the digit of a name for a number", () => {
    expect(name(`${UPDATE}        x = x2 |`)).toBe("expression");
    expect(name(`${UPDATE}        x = 2 |`)).toBe("unit");
  });
});

describe("input and output", () => {
  it("offers nothing for a port's name, a type after it and the signal after `<-`", () => {
    expect(name(`${INPUT}        |`)).toBe("none");
    expect(name(`${INPUT}        spikes |`)).toBe("type");
    expect(name(`${INPUT}        spikes <- |`)).toBe("signal");
    expect(name(`${INPUT}        I_stim pA <- |`)).toBe("signal");
    expect(name(`${INPUT}        spikes <- exc|`)).toBe("signal");
  });

  it("offers the signal words in the output block", () => {
    expect(name(`${MODEL}    output:\n        |`)).toBe("signal");
  });
});

describe("equations", () => {
  it("offers statements and names at the start of a line", () => {
    expect(name(`${EQUATIONS}        |`)).toBe("expression");
  });

  it("offers a type after `inline NAME`, and nothing while a name is declared", () => {
    expect(name(`${EQUATIONS}        inline |`)).toBe("none");
    expect(name(`${EQUATIONS}        recordable inline |`)).toBe("none");
    expect(name(`${EQUATIONS}        inline I_syn |`)).toBe("type");
    expect(name(`${EQUATIONS}        kernel |`)).toBe("none");
    expect(name(`${EQUATIONS}        kernel K |`)).toBe("none");
    expect(name(`${EQUATIONS}        kernel g_in, g_ex |`)).toBe("none");
  });

  it("offers an expression after `=`", () => {
    expect(name(`${EQUATIONS}        kernel K = |`)).toBe("expression");
    expect(name(`${EQUATIONS}        V_m' = -V_m / |`)).toBe("expression");
    expect(name(`${EQUATIONS}        inline I pA = 3 |`)).toBe("unit");
  });
});

describe("statements", () => {
  it("offers an expression in update, also inside nested blocks", () => {
    expect(name(`${UPDATE}        |`)).toBe("expression");
    expect(name(`${UPDATE}        x = |`)).toBe("expression");
    expect(name(`${UPDATE}        if |`)).toBe("expression");
    expect(name(`${UPDATE}        if a:\n            |`)).toBe("expression");
    expect(name(`${UPDATE}        for i in 0 ... 3:\n            while b:\n                |`)).toBe("expression");
  });

  it("knows the arguments of the event handlers", () => {
    const ports = at(`${MODEL}    onReceive(|`);
    expect(ports.name).toBe("port");
    expect([...(ports.kinds ?? [])]).toEqual(["input"]);
    expect(name(`${MODEL}    onReceive(sp|`)).toBe("port");
    expect(name(`${MODEL}    onCondition(|`)).toBe("expression");
    expect(name(`${MODEL}    onReceive(spikes):\n        |`)).toBe("expression");
  });

  it("offers nothing in a function's signature, an expression in its body", () => {
    expect(name(`${MODEL}    function f(x |`)).toBe("none");
    expect(name(`${MODEL}    function f(x real) real:\n        |`)).toBe("expression");
  });
});

describe("comments and strings", () => {
  it("offers nothing inside them", () => {
    expect(name(`${STATE}        x real = 1  # a com|`)).toBe("none");
    expect(name(`${UPDATE}        print("te|`)).toBe("none");
    expect(name('"""\nstate: the doc |')).toBe("none");
    expect(name(`${UPDATE}        print("a # b") + |`)).toBe("expression"); // the # is in a string
  });
});

describe("categories", () => {
  it("tells the role of a language word", () => {
    expect(categoryOf("state", "keyword", FALLBACK)).toBe("block");
    expect(categoryOf("onReceive", "keyword", FALLBACK)).toBe("block");
    expect(categoryOf("spike", "keyword", FALLBACK)).toBe("signal");
    expect(categoryOf("true", "keyword", FALLBACK)).toBe("atom");
    expect(categoryOf("while", "keyword", FALLBACK)).toBe("keyword");
    expect(categoryOf("mV", "unit", FALLBACK)).toBe("unit");
    expect(categoryOf("integer", "type", FALLBACK)).toBe("type");
    expect(categoryOf("exp", "function", FALLBACK)).toBe("function");
    expect(categoryOf("pi", "variable", FALLBACK)).toBe("variable");
  });

  it("decides what fits: no unit or block name in a statement, no variable after a number", () => {
    const statement = at(`${UPDATE}        x = |`);
    expect(allows(statement, "unit", "mV")).toBe(false);
    expect(allows(statement, "block", "state")).toBe(false);
    expect(allows(statement, "type", "real")).toBe(false);
    expect(allows(statement, "function", "exp")).toBe(true);
    expect(allows(statement, "keyword", "if")).toBe(true);
    const afterNumber = at(`${UPDATE}        x = 3 |`);
    expect(allows(afterNumber, "unit", "mV")).toBe(true);
    expect(allows(afterNumber, "keyword", "step")).toBe(true); // a word that continues the expression
    expect(allows(afterNumber, "keyword", "return")).toBe(false);
    expect(allows(afterNumber, "function", "exp")).toBe(false);
  });

  it("asks the server only for the kinds that can fit", () => {
    expect(serverTypes(at(`${STATE}        V_m |`)).sort()).toEqual(["type", "unit"]);
    expect(serverTypes(at(`${STATE}        V_m = 1 |`)).sort()).toEqual(["keyword", "unit"]);
    expect(serverTypes(at(`${UPDATE}        x = |`)).sort()).toEqual(["function", "keyword", "variable"]);
    expect(serverTypes(at(`${MODEL}    |`))).toEqual(["keyword"]);
    expect(serverTypes(at(`${MODEL}    onReceive(|`))).toEqual([]); // the model's own ports only: no server call
    expect(serverTypes(at(`${STATE}        |`))).toEqual([]);
  });
});

describe("where a unit can stand", () => {
  /** The word after the `|` is the one hovered: can a unit stand where it starts? */
  const unitAt = (snippet: string) => {
    const pos = snippet.indexOf("|");
    return unitCanStandAt(snippet.replace("|", ""), pos, FALLBACK);
  };

  it("is true as a declaration's type, after a number and after `*` or `/` with a number or a unit before", () => {
    expect(unitAt(`${STATE}        V_m |mV = -70 mV`)).toBe(true);
    expect(unitAt(`${STATE}        V_m mV = -70 |mV`)).toBe(true);
    expect(unitAt(`${UPDATE}        x = 1 / |s`)).toBe(true);
    expect(unitAt(`${UPDATE}        x = 5 mV / |ms`)).toBe(true);
    expect(unitAt(`${UPDATE}        x = (3 |ms)`)).toBe(true);
  });

  it("is false for a name in a statement and inside a comment", () => {
    expect(unitAt(`${UPDATE}        C = |C + 1`)).toBe(false);
    expect(unitAt(`${UPDATE}        x = y * |s`)).toBe(false);
    expect(unitAt(`${UPDATE}        x = 1  # a |mV comment`)).toBe(false);
    expect(unitAt(`${INPUT}        |spikes <- spike`)).toBe(false);
  });
});
