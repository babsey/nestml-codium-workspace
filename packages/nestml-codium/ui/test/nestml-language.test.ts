import { StringStream } from "@codemirror/language";
import { describe, expect, it } from "vitest";
import { State, token } from "../src/nestml-language";

function tokens(line: string, state: State = { inDocstring: false }): [string, string | null][] {
  const stream = new StringStream(line, 4, 4);
  const out: [string, string | null][] = [];
  while (!stream.eol()) {
    stream.start = stream.pos;
    const kind = token(stream, state);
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
