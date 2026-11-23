import { StringStream } from "@codemirror/language";
import { describe, expect, it } from "vitest";
import { FALLBACK, makeToken, parseVocabulary, State, token } from "../src/nestml-language";

function tokens(
  line: string,
  state: State = { inDocstring: false },
  tokenize: typeof token = token,
): [string, string | null][] {
  const stream = new StringStream(line, 4, 4);
  const out: [string, string | null][] = [];
  while (!stream.eol()) {
    stream.start = stream.pos;
    const kind = tokenize(stream, state);
    if (kind) out.push([stream.current(), kind]);
  }
  return out;
}

describe("nestml tokenizer", () => {
  it("classifies blocks, types, units and numbers", () => {
    expect(tokens("state:")[0]).toEqual(["state", "keyword"]);
    expect(tokens("V_m mV = -70 mV")).toEqual([
      ["V_m", "variableName"],
      ["mV", "unit"],
      ["=", "operator"],
      ["-", "operator"],
      ["70", "number"],
      ["mV", "unit"],
    ]);
    expect(tokens("x real = 1.5e-3")).toContainEqual(["real", "typeName"]);
    expect(tokens("x real = 1.5e-3")).toContainEqual(["1.5e-3", "number"]);
  });

  it("treats V_m' as a derivative", () => {
    expect(tokens("V_m' = 0")[0]).toEqual(["V_m'", "derivative"]);
  });

  it("handles comments, strings, decorators and the spike arrow", () => {
    expect(tokens("# hello")).toEqual([["# hello", "comment"]]);
    expect(tokens('"a b"')).toEqual([['"a b"', "string"]]);
    expect(tokens("@homogeneous")).toEqual([["@homogeneous", "meta"]]);
    expect(tokens("a <- b")[1]).toEqual(["<-", "operator"]);
  });

  it("keeps docstring state across lines", () => {
    const state: State = { inDocstring: false };
    expect(tokens('"""start', state)[0][1]).toBe("comment");
    expect(state.inDocstring).toBe(true);
    expect(tokens('end""" real', state).map((t) => t[1])).toEqual(["comment", "typeName"]);
    expect(state.inDocstring).toBe(false);
  });
});

describe("the vocabulary", () => {
  const vocabulary = { ...FALLBACK, units: ["uV", "GHz", "V", "s", "m", "C"], keywords: ["kernel"], atoms: ["true"] };
  const custom = makeToken(vocabulary);

  it("decides what is coloured: a unit the built-in lists lack, and a word that is no longer a keyword", () => {
    expect(tokens("x uV = 1 GHz", undefined, custom).map((t) => t[1])).toEqual([
      "variableName",
      "unit",
      "operator",
      "number",
      "unit",
    ]);
    expect(tokens("x uV = 1", undefined, token)[1]).toEqual(["uV", "variableName"]); // not in the built-in list
    expect(tokens("while", undefined, custom)).toEqual([["while", "variableName"]]);
    expect(tokens("while", undefined, token)).toEqual([["while", "keyword"]]);
  });

  it("colours a one-letter unit only where a unit can stand", () => {
    const kinds = (line: string) => tokens(line, undefined, custom).filter((t) => /^[VsmC]$/.test(t[0]));
    expect(kinds("x = 1 s")).toEqual([["s", "unit"]]);
    expect(kinds("x = 5 / s")).toEqual([["s", "unit"]]);
    expect(kinds("x = a / s")).toEqual([["s", "variableName"]]); // no number before the operator: `s` is a variable here
  });

  it("keeps a variable named like a unit a variable", () => {
    for (const line of ["C = 2", "y = C * 3", "z = m + s", "if V > 1:"]) {
      expect(tokens(line, undefined, custom).filter((t) => t[1] === "unit")).toEqual([]);
    }
  });

  it("takes the type of a declaration and a value with a unit", () => {
    expect(tokens("x m = 1 m", undefined, custom)).toContainEqual(["m", "unit"]);
    expect(tokens("x m = 1 m", undefined, custom).filter((t) => t[1] === "unit")).toHaveLength(2);
    expect(tokens("rate = 1 / s", undefined, custom)).toContainEqual(["s", "unit"]);
    expect(tokens("t_ref = (1 * s)", undefined, custom)).toContainEqual(["s", "unit"]);
  });

  it("is read from a server answer only when it is five lists of strings", () => {
    expect(parseVocabulary({ ...FALLBACK, nestml_version: "9.0.1" })).toEqual(FALLBACK);
    expect(parseVocabulary(null)).toBeNull();
    expect(parseVocabulary({ ...FALLBACK, units: "mV" })).toBeNull();
    expect(parseVocabulary({ ...FALLBACK, blocks: [1] })).toBeNull();
    const { atoms: _atoms, ...missing } = FALLBACK;
    expect(parseVocabulary(missing)).toBeNull();
  });
});
