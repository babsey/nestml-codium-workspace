// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Finding, GenerationReport } from "../src/api";
import { GenerationDialog, describeReport } from "../src/generation";

const finding = (severity: Finding["severity"], line: number | undefined, message: string, code = "CODE"): Finding => ({
  severity,
  code,
  message,
  line,
  column: line === undefined ? undefined : 8,
});

const report = (over: Partial<GenerationReport> = {}): GenerationReport => ({
  target: "python_standalone",
  verdict: "generated",
  findings: [],
  detail: null,
  duration_s: 1.8,
  cached: false,
  ...over,
});

describe("describeReport", () => {
  it("says a generated model was accepted, with the time, and does not oversell it", () => {
    const d = describeReport(report());
    expect(d.tone).toBe("ok");
    expect(d.headline).toContain("generated code");
    expect(d.explanation).toContain("1.8 s");
    expect(d.explanation).toContain("not that it behaves correctly");
    expect(describeReport(report({ cached: true })).explanation).toContain("from the cache");
  });

  it("counts the errors of a rejected model, with the right plural", () => {
    const one = describeReport(report({ verdict: "model_errors", findings: [finding("error", 7, "units")] }));
    const two = describeReport(
      report({
        verdict: "model_errors",
        findings: [finding("error", 7, "a"), finding("error", 8, "b"), finding("warning", 1, "w")],
      }),
    );
    expect(one.tone).toBe("error");
    expect(one.headline).toContain("(1 error)");
    expect(two.headline).toContain("(2 errors)"); // warnings are not counted
    expect(one.explanation).toContain("every code generator");
  });

  it("never words an inconclusive result as a failure of the model", () => {
    const d = describeReport(report({ verdict: "inconclusive", detail: "UndefinedError: x is undefined" }));
    expect(d.tone).toBe("neutral");
    expect(d.headline.toLowerCase()).toContain("inconclusive");
    expect(d.headline.toLowerCase()).not.toContain("reject");
    expect(d.explanation).toContain("says nothing against yours");
    expect(d.explanation).toContain("UndefinedError: x is undefined");
  });

  it("reports problems with the check itself as such", () => {
    expect(describeReport(report({ verdict: "timeout", detail: "did not finish within 180 s" }))).toMatchObject({
      tone: "failed",
      headline: "! The check timed out",
      explanation: "did not finish within 180 s",
    });
    expect(describeReport(report({ verdict: "internal", detail: "boom" }))).toMatchObject({
      tone: "failed",
      headline: "! The check could not run",
      explanation: "boom",
    });
  });
});

const PAGE = `
  <button id="trigger" aria-label="Check generation"><svg></svg></button><button id="pill" hidden></button>
  <dialog id="dialog">
    <p id="headline"></p><p id="explanation"></p><ul id="list"></ul>
    <button id="close">Close</button>
  </dialog>`;

const q = (id: string) => document.getElementById(id) as HTMLElement;
let onSelect: ReturnType<typeof vi.fn>;
let notify: ReturnType<typeof vi.fn>;
let dialog: GenerationDialog;
const rows = () => [...q("list").querySelectorAll("li button.finding")] as HTMLButtonElement[];
const isOpen = () => (q("dialog") as HTMLDialogElement).open;

beforeAll(() => {
  // jsdom has no real <dialog>: model just the part we rely on (an `open` attribute)
  const proto = HTMLDialogElement.prototype as unknown as Record<string, unknown>;
  proto.showModal = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  proto.close = function (this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
});

beforeEach(() => {
  document.body.innerHTML = PAGE;
  onSelect = vi.fn();
  notify = vi.fn();
  dialog = new GenerationDialog(
    {
      dialog: q("dialog") as HTMLDialogElement,
      headline: q("headline"),
      explanation: q("explanation"),
      list: q("list"),
      close: q("close") as HTMLButtonElement,
      trigger: q("trigger") as HTMLButtonElement,
      pill: q("pill") as HTMLButtonElement,
    },
    onSelect,
    notify,
  );
});

describe("GenerationDialog", () => {
  it("opens in a running state and keeps the button from starting a second check", () => {
    dialog.start();
    expect(isOpen()).toBe(true);
    expect(dialog.isRunning).toBe(true);
    expect(q("headline").textContent).toContain("Asking NESTML");
    expect(q("headline").dataset.tone).toBe("running");
    expect(q("explanation").textContent).toContain("close this window");
    expect(q("list").textContent).not.toContain("No findings"); // nothing is known yet: do not claim "none"
    expect((q("trigger") as HTMLButtonElement).disabled).toBe(true);
    expect(q("trigger").getAttribute("aria-label")).toBe("Checking generation…");
    expect(q("trigger").hasAttribute("aria-busy")).toBe(true);
    expect(q("trigger").querySelector("svg")).not.toBeNull(); // the icon stays
  });

  it("shows a generated model and gives the button back", () => {
    dialog.start();
    dialog.show(report());
    expect(dialog.isRunning).toBe(false);
    expect(q("headline").dataset.tone).toBe("ok");
    expect(q("headline").textContent).toContain("generated code");
    expect((q("trigger") as HTMLButtonElement).disabled).toBe(false);
    expect(q("trigger").getAttribute("aria-label")).toBe("Check generation");
    expect(q("trigger").hasAttribute("aria-busy")).toBe(false);
    expect(q("list").textContent).toContain("No findings");
    expect(notify).not.toHaveBeenCalled(); // the dialog is open: the user sees it
  });

  it("lists errors first, then warnings, each in document order, and jumps to the one that is clicked", () => {
    const later = finding("error", 9, "second", "B");
    const first = finding("error", 7, "first", "A");
    dialog.start();
    dialog.show(report({ verdict: "model_errors", findings: [later, finding("warning", 1, "a warning", "W"), first] }));
    expect(rows().map((b) => b.querySelector(".msg")!.textContent)).toEqual(["first", "second", "a warning"]);
    expect(rows()[0].querySelector(".where")!.textContent).toBe("7:9"); // the server's column is 0-based
    rows()[0].click();
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0]).toBe(first);
    expect(isOpen()).toBe(false);
  });

  it("shows an inconclusive result without any error rows", () => {
    dialog.start();
    dialog.show(report({ verdict: "inconclusive", detail: "AssertionError: Synapses only support one port" }));
    expect(q("headline").dataset.tone).toBe("neutral");
    expect(rows()).toHaveLength(0);
    expect(q("explanation").textContent).toContain("Synapses only support one port");
  });

  it("warns that positions may be off when the text changed during the check", () => {
    dialog.start();
    dialog.show(report({ verdict: "model_errors", findings: [finding("error", 7, "x")] }), true);
    expect(q("explanation").textContent).toContain("text changed while NESTML was working");
  });

  it("shows a failure to reach the server", () => {
    dialog.start();
    dialog.fail("Failed to fetch");
    expect(q("headline").dataset.tone).toBe("failed");
    expect(q("explanation").textContent).toBe("Failed to fetch");
    expect((q("trigger") as HTMLButtonElement).disabled).toBe(false);
  });

  it("delivers a result that arrives after the dialog was closed through notify, without reopening it", () => {
    dialog.start();
    q("close").click();
    expect(isOpen()).toBe(false);
    dialog.show(report({ verdict: "model_errors", findings: [finding("error", 7, "x")] }));
    expect(isOpen()).toBe(false);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining("NESTML rejects this model"));
    dialog.start();
    q("close").click();
    dialog.fail("boom");
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it("renders messages and details as text, never as HTML", () => {
    const evil = '<img src=x onerror="window.__pwned = true"><b>bold</b>';
    dialog.start();
    dialog.show(
      report({ verdict: "model_errors", findings: [finding("error", 7, evil, "<script>x</script>")], detail: evil }),
    );
    expect(q("dialog").querySelector("img, b, script")).toBeNull();
    expect(rows()[0].querySelector(".msg")!.textContent).toBe(evil);
    dialog.fail(evil);
    expect(q("dialog").querySelector("img, b, script")).toBeNull();
    expect((window as unknown as { __pwned?: boolean }).__pwned).toBeUndefined();
  });

  it("keeps the last result in a pill, hides it when the text changes, and reopens the dialog from it", () => {
    const pill = q("pill") as HTMLButtonElement;
    expect(pill.hidden).toBe(true);
    dialog.start();
    expect(pill.hidden).toBe(true); // nothing known while running
    dialog.show(report({ verdict: "model_errors", findings: [finding("error", 7, "a"), finding("error", 8, "b")] }));
    expect(pill.hidden).toBe(false);
    expect(pill.textContent).toBe("Generation ✖ 2 errors");
    expect(pill.className).toContain("error");
    q("close").click();
    pill.click();
    expect(isOpen()).toBe(true);
    dialog.forget();
    expect(pill.hidden).toBe(true);
  });

  it("shows no pill for a result about text that has since changed", () => {
    dialog.start();
    dialog.show(report(), true);
    expect((q("pill") as HTMLButtonElement).hidden).toBe(true);
  });

  it("words an inconclusive pill neutrally", () => {
    dialog.start();
    dialog.show(report({ verdict: "inconclusive" }));
    expect(q("pill").textContent).toBe("Generation ?");
    expect(q("pill").className).toContain("idle");
  });
});
