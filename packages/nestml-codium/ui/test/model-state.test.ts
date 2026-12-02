import { describe, expect, it } from "vitest";
import { MODEL_ID, versionState } from "../src/model-state";

describe("versionState", () => {
  it("an older version is sealed, whatever its check said", () => {
    expect(versionState(1, 2, true)).toBe("sealed");
    expect(versionState(1, 2, false)).toBe("sealed");
  });
  it("the newest version is validated or a draft", () => {
    expect(versionState(2, 2, true)).toBe("validated");
    expect(versionState(2, 2, false)).toBe("draft");
  });
});

describe("MODEL_ID", () => {
  it("accepts what the server accepts", () => {
    expect(MODEL_ID.test("iaf_psc_exp")).toBe(true);
    expect(MODEL_ID.test("a".repeat(64))).toBe(true);
  });
  it("refuses the rest", () => {
    for (const bad of ["", "1a", "a b", "a-b", "../x", "a".repeat(65), "é"]) expect(MODEL_ID.test(bad)).toBe(false);
  });
});
