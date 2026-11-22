// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Finding } from "../src/api";
import { FindingsPanel } from "../src/findings-panel";

const PAGE = `
  <button id="pill" class="pill idle">Not checked</button>
  <span id="state"></span>
  <div id="summary"></div>
  <div id="filters">
    <button data-filter="all" aria-pressed="true">All</button>
    <button data-filter="error" aria-pressed="false">Errors</button>
    <button data-filter="warning" aria-pressed="false">Warnings</button>
  </div>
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
const rows = () => [...q("list").querySelectorAll("li")];
const rowTexts = () => rows().map((li) => li.querySelector(".msg")?.textContent ?? li.textContent);

beforeEach(() => {
  document.body.innerHTML = PAGE;
  onSelect = vi.fn();
  panel = new FindingsPanel(
    {
      state: q("state"),
      summary: q("summary"),
      filters: q("filters"),
      list: q("list"),
      pill: q("pill") as HTMLButtonElement,
    },
    onSelect,
  );
});

describe("before any check", () => {
  it("says so instead of claiming there are no problems", () => {
    expect(q("state").textContent).toBe("Not checked yet");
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

  it("lists them in document order with position, message and code", () => {
    expect(rowTexts()).toEqual(["first error", "second error", "later warning"]);
    const first = rows()[0];
    expect(first.querySelector(".where")?.textContent).toBe("1:1");
    expect(rows()[1].querySelector(".where")?.textContent).toBe("3:10");
    expect(first.querySelector(".code")?.textContent).toBe("CODE");
    expect(first.querySelector(".sr-only")?.textContent).toBe("error"); // severity is not conveyed by colour alone
  });

  it("shows counts in the badges, the filters, the state and the header pill", () => {
    expect(q("summary").textContent).toContain("✖ 2");
    expect(q("summary").textContent).toContain("▲ 1");
    expect(q("summary").getAttribute("aria-label")).toBe("2 errors, 1 warning");
    expect([...q("filters").querySelectorAll("button")].map((b) => b.textContent)).toEqual([
      "All (3)",
      "Errors (2)",
      "Warnings (1)",
    ]);
    expect(q("state").textContent).toBe("Up to date");
    expect(q("pill").textContent).toBe("✖ 2 errors, 1 warning");
    expect(q("pill").className).toContain("error");
  });

  it("filters by severity and marks the active filter", () => {
    (q("filters").querySelector('[data-filter="error"]') as HTMLElement).click();
    expect(rowTexts()).toEqual(["first error", "second error"]);
    const pressed = [...q("filters").querySelectorAll("button")].map((b) => b.getAttribute("aria-pressed"));
    expect(pressed).toEqual(["false", "true", "false"]);
    (q("filters").querySelector('[data-filter="warning"]') as HTMLElement).click();
    expect(rowTexts()).toEqual(["later warning"]);
    (q("filters").querySelector('[data-filter="all"]') as HTMLElement).click();
    expect(rows()).toHaveLength(3);
  });

  it("tells you when a filter has nothing to show", () => {
    panel.setFindings([f("error", 1, 0, "only error")]);
    panel.setFilter("warning");
    expect(q("list").textContent).toContain("No warnings");
    expect(q("list").querySelector("button.finding")).toBeNull();
  });

  it("reports the clicked finding and nothing else", () => {
    (rows()[1].querySelector("button") as HTMLElement).click();
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0]).toMatchObject({ message: "second error", line: 3 });
  });

  it("moves focus to the first finding when the header pill is clicked", () => {
    q("pill").click();
    expect(document.activeElement).toBe(rows()[0].querySelector("button"));
  });
});

describe("clean code and warnings only", () => {
  it("shows a clear all-good state", () => {
    panel.setFindings([]);
    expect(q("pill").textContent).toBe("✓ No problems");
    expect(q("pill").className).toContain("ok");
    expect(q("list").textContent).toContain("No problems found");
    expect(q("summary").querySelectorAll(".zero")).toHaveLength(2);
  });

  it("uses the warning style when there are no errors", () => {
    panel.setFindings([f("warning", 2, 2, "careful")]);
    expect(q("pill").textContent).toBe("▲ 1 warning");
    expect(q("pill").className).toContain("warning");
  });
});

describe("while checking and when the check fails", () => {
  it("keeps the previous list on screen while a new check runs", () => {
    panel.setFindings([f("error", 1, 0, "old")]);
    panel.setChecking();
    expect(rowTexts()).toEqual(["old"]);
    expect(q("state").textContent).toBe("Checking…");
    expect(q("pill").className).toContain("busy");
    expect(q("list").hasAttribute("aria-busy")).toBe(true);
    panel.setFindings([]);
    expect(q("list").hasAttribute("aria-busy")).toBe(false);
    expect(q("pill").className).not.toContain("busy");
  });

  it("shows why a check could not run, and never claims the code is fine", () => {
    panel.setFailed("/api/check answered HTTP 404 without JSON (restart nestml-codium)");
    expect(q("state").textContent).toBe("Check failed");
    expect(q("pill").textContent).toBe("! Check failed");
    expect(q("list").textContent).toContain("HTTP 404");
    expect(q("list").textContent).not.toContain("No problems");
  });

  it("shows no counts at all when there is no valid result, instead of zeros", () => {
    panel.setFindings([f("error", 1, 0, "old")]);
    panel.setFailed("down");
    expect(q("summary").textContent).toContain("✖ –");
    expect(q("summary").textContent).toContain("▲ –");
    expect(q("summary").getAttribute("aria-label")).toBe("Not checked");
    expect([...q("filters").querySelectorAll("button")].map((b) => b.textContent)).toEqual([
      "All",
      "Errors",
      "Warnings",
    ]);
    expect(q("list").querySelector("button.finding")).toBeNull(); // the old finding is gone, not shown as current
    panel.setFindings([]); // the next good check brings the numbers back
    expect(q("summary").textContent).toContain("✖ 0");
    expect(q("filters").querySelector("button")?.textContent).toBe("All (0)");
  });

  it("also shows dashes before the first check", () => {
    expect(q("summary").textContent).toContain("✖ –");
    expect(q("filters").querySelector("button")?.textContent).toBe("All");
  });
});

describe("untrusted text", () => {
  it("renders messages as text, never as HTML", () => {
    const evil = '<img src=x onerror="window.__pwned = true"><b>bold</b>';
    panel.setFindings([f("error", 1, 0, evil, "<script>x</script>")]);
    expect(q("list").querySelector("img, b, script")).toBeNull();
    expect(q("list").querySelector(".msg")?.textContent).toBe(evil);
    expect(q("list").querySelector(".code")?.textContent).toBe("<script>x</script>");
    expect((window as unknown as { __pwned?: boolean }).__pwned).toBeUndefined();
  });

  it("renders a failure message as text too", () => {
    panel.setFailed("<img src=x>");
    expect(q("list").querySelector("img")).toBeNull();
  });
});
