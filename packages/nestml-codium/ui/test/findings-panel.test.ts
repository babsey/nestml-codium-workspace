// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Finding } from "../src/api";
import { FindingsPanel } from "../src/findings-panel";

const PAGE = `
  <button id="pill" class="pill idle">Not checked</button>
  <h2 id="summary"></h2>
  <ul id="list"></ul>`;

const f = (severity: Finding["severity"], line: number, column: number, message: string, code = "CODE"): Finding => ({
  severity,
  code,
  message,
  line,
  column,
});

let onSelect: ReturnType<typeof vi.fn>;
let panel: FindingsPanel;
const q = (id: string) => document.getElementById(id) as HTMLElement;
const cards = () => [...q("list").querySelectorAll("li[data-severity]")] as HTMLElement[];

beforeEach(() => {
  document.body.innerHTML = PAGE;
  onSelect = vi.fn();
  panel = new FindingsPanel({ summary: q("summary"), list: q("list"), pill: q("pill") as HTMLButtonElement }, onSelect);
});

describe("before any check", () => {
  it("says so instead of claiming there are no problems", () => {
    expect(q("summary").textContent).toBe("Not checked yet");
    expect(q("pill").textContent).toBe("Not checked");
    expect(q("pill").className).toContain("idle");
    expect(q("list").textContent).toContain("checks your code");
    expect(q("list").textContent).not.toContain("No problems");
  });
});

describe("with findings", () => {
  const items = [
    f("warning", 5, 1, "later warning"),
    f("error", 3, 9, "second error"),
    f("error", 1, 0, "first error"),
  ];
  beforeEach(() => panel.setFindings(items));

  it("makes a card per finding in document order: code, position (column + 1) and message", () => {
    expect(cards().map((c) => c.querySelector("button")?.textContent)).toEqual([
      "CODE · line 1:1 — first error",
      "CODE · line 3:10 — second error",
      "CODE · line 5:2 — later warning",
    ]);
    expect(cards().map((c) => c.dataset.severity)).toEqual(["error", "error", "warning"]);
  });

  it("sums them up in one line and in the header pill", () => {
    expect(q("summary").textContent).toBe("2 errors · 1 warning");
    expect(q("summary").dataset.ok).toBe("false");
    expect(q("pill").textContent).toBe("✖ 2 errors, 1 warning");
    expect(q("pill").className).toContain("error");
  });

  it("reports the clicked finding and nothing else", () => {
    (cards()[1].querySelector("button") as HTMLElement).click();
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0]).toMatchObject({ message: "second error", line: 3 });
  });

  it("moves focus to the first finding when the header pill is clicked", () => {
    q("pill").click();
    expect(document.activeElement).toBe(cards()[0].querySelector("button"));
  });
});

describe("clean code and warnings only", () => {
  it("shows a clear all-good state", () => {
    panel.setFindings([]);
    expect(q("pill").textContent).toBe("✓ No problems");
    expect(q("pill").className).toContain("ok");
    expect(q("summary").textContent).toBe("No problems");
    expect(q("list").textContent).toContain("No problems found");
  });

  it("uses the warning style when there are no errors", () => {
    panel.setFindings([f("warning", 2, 2, "careful")]);
    expect(q("pill").textContent).toBe("▲ 1 warning");
    expect(q("pill").className).toContain("warning");
    expect(q("summary").dataset.ok).toBe("true");
  });
});

describe("while checking and when the check fails", () => {
  it("keeps the previous list on screen while a new check runs", () => {
    panel.setFindings([f("error", 1, 0, "old")]);
    panel.setChecking();
    expect(cards()).toHaveLength(1);
    expect(q("summary").textContent).toBe("Checking…");
    expect(q("pill").className).toContain("busy");
    expect(q("list").hasAttribute("aria-busy")).toBe(true);
    panel.setFindings([]);
    expect(q("list").hasAttribute("aria-busy")).toBe(false);
    expect(q("pill").className).not.toContain("busy");
  });

  it("shows why a check could not run, and never claims the code is fine", () => {
    panel.setFindings([f("error", 1, 0, "old")]);
    panel.setFailed("/api/check answered HTTP 404 without JSON (restart nestml-codium)");
    expect(q("summary").textContent).toBe("Check failed");
    expect(q("pill").textContent).toBe("! Check failed");
    expect(q("list").textContent).toContain("HTTP 404");
    expect(q("list").textContent).not.toContain("No problems");
    expect(cards()).toHaveLength(0); // the old finding is gone, not shown as current
  });
});

describe("untrusted text", () => {
  it("renders messages as text, never as HTML", () => {
    const evil = '<img src=x onerror="window.__pwned = true"><b>bold</b>';
    panel.setFindings([f("error", 1, 0, evil, "<script>x</script>")]);
    expect(q("list").querySelector("img, b, script")).toBeNull();
    expect(cards()[0].textContent).toContain(evil);
    expect((window as unknown as { __pwned?: boolean }).__pwned).toBeUndefined();
  });

  it("renders a failure message as text too", () => {
    panel.setFailed("<img src=x>");
    expect(q("list").querySelector("img")).toBeNull();
  });
});
