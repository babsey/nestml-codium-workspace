import type { Finding } from "./api";

export type Filter = "all" | "error" | "warning";
export interface Counts {
  error: number;
  warning: number;
  info: number;
  total: number;
}

const RANK: Record<Finding["severity"], number> = { error: 0, warning: 1, info: 2 };

/** Order by position (findings without a line last), then errors before warnings at the same spot. */
export function sortFindings(items: readonly Finding[]): Finding[] {
  const at = (n: number | undefined) => n ?? Number.MAX_SAFE_INTEGER;
  return [...items].sort(
    (a, b) => at(a.line) - at(b.line) || at(a.column) - at(b.column) || RANK[a.severity] - RANK[b.severity],
  );
}

/** Errors first, then warnings, then info; each group in document order. For lists where the errors matter most. */
export function sortBySeverity(items: readonly Finding[]): Finding[] {
  return sortFindings(items).sort((a, b) => RANK[a.severity] - RANK[b.severity]); // sort is stable: positions stay
}

export function summarize(items: readonly Finding[]): Counts {
  const counts: Counts = { error: 0, warning: 0, info: 0, total: items.length };
  for (const f of items) counts[f.severity] += 1;
  return counts;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function summaryText(c: Counts, separator = ", "): string {
  if (c.total === 0) return "No problems";
  const parts: string[] = [];
  if (c.error) parts.push(plural(c.error, "error"));
  if (c.warning) parts.push(plural(c.warning, "warning"));
  if (c.info) parts.push(`${c.info} info`);
  return parts.join(separator);
}

export function matchesFilter(f: Finding, filter: Filter): boolean {
  return filter === "all" || f.severity === filter;
}

/** "line:column" as editors show it: the server's column is 0-based, so add one. */
export function displayPosition(f: Finding): string {
  if (f.line === undefined) return "–";
  return f.column === undefined ? `${f.line}` : `${f.line}:${f.column + 1}`;
}

const isWordChar = (ch: string) => /[\w$']/.test(ch);

/** The span to mark for a finding at `column`: the whole identifier there, else the single character. */
export function wordRange(lineText: string, column: number): [number, number] {
  const len = lineText.length;
  if (len === 0) return [0, 0];
  const at = Math.min(Math.max(column, 0), len - 1);
  if (!isWordChar(lineText[at])) return [at, at + 1];
  let from = at;
  let to = at + 1;
  while (from > 0 && isWordChar(lineText[from - 1])) from -= 1;
  while (to < len && isWordChar(lineText[to])) to += 1;
  return [from, to];
}
