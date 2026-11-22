import { describe, expect, it } from "vitest";
import type { Finding } from "../src/api";
import {
  displayPosition,
  matchesFilter,
  sortBySeverity,
  sortFindings,
  summarize,
  summaryText,
  wordRange,
} from "../src/findings-model";

const f = (severity: Finding["severity"], line?: number, column?: number, message = "m"): Finding => ({
  severity,
  code: "C",
  message,
  line,
  column,
});

describe("sortFindings", () => {
  it("orders by line, then column, then errors before warnings, and puts position-less ones last", () => {
    const input = [f("warning", 5, 1), f("error", undefined), f("warning", 2, 8), f("error", 2, 8), f("error", 2, 3)];
    const out = sortFindings(input);
    expect(out.map((x) => [x.line, x.column, x.severity])).toEqual([
      [2, 3, "error"],
      [2, 8, "error"],
      [2, 8, "warning"],
      [5, 1, "warning"],
      [undefined, undefined, "error"],
    ]);
  });

  it("does not modify its input", () => {
    const input = [f("warning", 9), f("error", 1)];
    sortFindings(input);
    expect(input.map((x) => x.line)).toEqual([9, 1]);
  });
});

describe("summaries", () => {
  it("counts by severity", () => {
    const counts = summarize([f("error"), f("error"), f("warning"), f("info")]);
    expect(counts).toEqual({ error: 2, warning: 1, info: 1, total: 4 });
  });

  it("words the counts with correct plurals", () => {
    expect(summaryText(summarize([]))).toBe("No problems");
    expect(summaryText(summarize([f("error")]))).toBe("1 error");
    expect(summaryText(summarize([f("error"), f("error"), f("warning")]))).toBe("2 errors, 1 warning");
    expect(summaryText(summarize([f("warning"), f("warning"), f("info")]))).toBe("2 warnings, 1 info");
  });

  it("filters", () => {
    expect(matchesFilter(f("error"), "all") && matchesFilter(f("warning"), "all")).toBe(true);
    expect(matchesFilter(f("error"), "error")).toBe(true);
    expect(matchesFilter(f("warning"), "error")).toBe(false);
    expect(matchesFilter(f("info"), "warning")).toBe(false);
  });
});

describe("displayPosition", () => {
  it("shows a 1-based column although the server's is 0-based", () => {
    expect(displayPosition(f("error", 3, 9))).toBe("3:10");
    expect(displayPosition(f("error", 3, 0))).toBe("3:1");
  });
  it("copes with missing parts", () => {
    expect(displayPosition(f("error", 7))).toBe("7");
    expect(displayPosition(f("error"))).toBe("–");
  });
});

describe("wordRange", () => {
  //        0         1         2         3
  //        01234567890123456789012345678901234
  const line = "        V_m' = -(V_m - E_L) + zzz$1";

  it("covers the whole identifier whichever of its characters the column points at", () => {
    expect(wordRange(line, 8)).toEqual([8, 12]); // V_m' with its derivative mark
    expect(wordRange(line, 10)).toEqual([8, 12]);
    expect(wordRange(line, 12 - 1)).toEqual([8, 12]);
    expect(wordRange(line, 30)).toEqual([30, 35]); // zzz$1 ($ and digits belong to a name)
    expect(wordRange(line, 34)).toEqual([30, 35]);
  });
  it("marks a single character for operators and spaces", () => {
    expect(wordRange("V_m + 1", 4)).toEqual([4, 5]);
    expect(wordRange("a  b", 1)).toEqual([1, 2]);
  });
  it("clamps a column past the end and handles empty lines", () => {
    expect(wordRange("abc", 99)).toEqual([0, 3]);
    expect(wordRange("ab ", 99)).toEqual([2, 3]);
    expect(wordRange("", 4)).toEqual([0, 0]);
    expect(wordRange("abc", -3)).toEqual([0, 3]);
  });
});

describe("sortBySeverity", () => {
  it("puts errors before warnings before info, each group in document order", () => {
    const input = [f("warning", 1, 0), f("error", 9, 4), f("info", 2, 0), f("warning", 3, 0), f("error", 7, 8)];
    expect(sortBySeverity(input).map((x) => [x.severity, x.line])).toEqual([
      ["error", 7],
      ["error", 9],
      ["warning", 1],
      ["warning", 3],
      ["info", 2],
    ]);
  });

  it("does not modify its input", () => {
    const input = [f("warning", 1), f("error", 5)];
    sortBySeverity(input);
    expect(input.map((x) => x.severity)).toEqual(["warning", "error"]);
  });
});
