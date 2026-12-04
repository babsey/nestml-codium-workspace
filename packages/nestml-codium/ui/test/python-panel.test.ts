// @vitest-environment jsdom
import { syntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PythonReport } from "../src/api";
import { python } from "../src/python-language";
import { PythonPanel } from "../src/python-panel";

const tokens = (text: string): [string, string][] => {
  const found: [string, string][] = [];
  const state = EditorState.create({ doc: text, extensions: [python] });
  syntaxTree(state).iterate({
    enter: (n) => {
      if (n.name !== "Document" && n.from < n.to) found.push([n.name, text.slice(n.from, n.to)]);
    },
  });
  return found;
};

describe("the Python highlighter", () => {
  it("knows keywords, the names after def and class, atoms, numbers and comments", () => {
    const t = tokens("def step(self, dt):  # advance\n    return 0.5e-3 if self is None else 1\n");
    expect(t).toContainEqual(["keyword", "def"]);
    expect(t).toContainEqual(["variableName.definition", "step"]); // the name that def makes
    expect(t).toContainEqual(["atom", "self"]);
    expect(t).toContainEqual(["comment", "# advance"]);
    expect(t).toContainEqual(["keyword", "return"]);
    expect(t).toContainEqual(["number", "0.5e-3"]);
    expect(t).toContainEqual(["atom", "None"]);
    expect(t).toContainEqual(["keyword", "else"]);
    expect(tokens("class Neuron_m(Neuron):\n")).toContainEqual(["variableName.definition", "Neuron_m"]);
  });

  it("knows strings, with their escapes, and strings over several lines", () => {
    expect(tokens("x = 'it\\'s'  # c\n")).toContainEqual(["string", "'it\\'s'"]);
    const t = tokens('"""\ndoc "quoted" text\n"""\ny = 1\n');
    expect(t.filter(([n]) => n === "string").map(([, s]) => s)).toEqual(['"""', 'doc "quoted" text', '"""']);
    expect(t).toContainEqual(["number", "1"]);
    expect(tokens("# only a comment")).toEqual([["comment", "# only a comment"]]);
  });

  it("knows decorators, and takes a word that merely contains a keyword for a name", () => {
    expect(tokens("@property\ndef a(): pass\n")).toContainEqual(["meta", "@property"]);
    expect(tokens("define = important\n").some(([n]) => n === "keyword")).toBe(false);
  });
});

const report = (over: Partial<PythonReport> = {}): PythonReport => ({
  target: "python_standalone",
  verdict: "generated",
  findings: [],
  detail: null,
  duration_s: 3.2,
  cached: false,
  files: [{ name: "m.py", code: "class Neuron_m:\n    pass\n" }],
  ...over,
});

describe("the Python panel", () => {
  let text: string;
  let ask: ReturnType<typeof vi.fn>;
  let root: HTMLElement;
  const make = () => new PythonPanel(root, { text: () => text, python: (code) => ask(code) });
  const code = () => [...root.querySelectorAll(".cm-line")].map((l) => l.textContent).join("\n");
  const status = () => root.querySelector(".py-status")!.textContent;
  const flush = () => new Promise((r) => setTimeout(r));

  beforeEach(() => {
    text = "model m:\n";
    ask = vi.fn(async () => report());
    root = document.createElement("div");
    document.body.replaceChildren(root);
  });

  it("says what to do before it was shown, and makes the code when it is shown", async () => {
    const panel = make();
    expect(status()).toContain("Open this tab");
    expect(ask).not.toHaveBeenCalled();
    panel.show();
    expect(status()).toContain("Generating");
    expect(root.querySelector<HTMLButtonElement>(".py-btn")!.disabled).toBe(true); // Refresh, while it works
    await flush();
    expect(ask).toHaveBeenCalledWith("model m:\n");
    expect(code()).toBe("class Neuron_m:\n    pass\n"); // the lines of the file (and the empty one after the last)
    expect(status()).toBe("m.py · NESTML's Python target, 3.2 s");
    expect(root.querySelector<HTMLButtonElement>(".py-btn")!.disabled).toBe(false);
  });

  it("does not make it again for the same text, makes it for another, and says when the text changed meanwhile", async () => {
    const panel = make();
    panel.show();
    await flush();
    panel.show();
    expect(ask).toHaveBeenCalledTimes(1);
    text = "model m:\n  # edited\n";
    panel.markStale();
    expect(status()).toContain("changed since: Refresh");
    expect(ask).toHaveBeenCalledTimes(1); // typing makes nothing
    panel.show();
    await flush();
    expect(ask).toHaveBeenCalledTimes(2);
    expect(status()).not.toContain("changed since");
  });

  it("says why there is no code, with the words of the generation check, and has nothing to copy", async () => {
    ask = vi.fn(async () => report({ verdict: "model_errors", files: [], findings: [{ severity: "error" } as never] }));
    const panel = make();
    panel.show();
    await flush();
    expect(root.querySelector(".py-headline")?.textContent).toContain("NESTML rejects this model");
    expect(root.querySelector<HTMLElement>(".py-note")!.hidden).toBe(false);
    expect(code()).toBe("");
    expect(root.querySelectorAll(".py-btn")[1].hasAttribute("disabled")).toBe(true); // Copy
    ask = vi.fn(async () => report({ verdict: "inconclusive", files: [], detail: "x" }));
    await panel.generate();
    expect(root.querySelector(".py-headline")?.textContent).toContain("Inconclusive");
  });

  it("lets one choose among several files, and shows the first", async () => {
    ask = vi.fn(async () =>
      report({
        files: [
          { name: "a.py", code: "a = 1\n" },
          { name: "b.py", code: "b = 2\n" },
        ],
      }),
    );
    const panel = make();
    panel.show();
    await flush();
    const pick = root.querySelector<HTMLSelectElement>(".py-file")!;
    expect(pick.hidden).toBe(false);
    expect([...pick.options].map((o) => o.textContent)).toEqual(["a.py", "b.py"]);
    expect(code()).toContain("a = 1");
    pick.value = "1";
    pick.dispatchEvent(new Event("change"));
    expect(code()).toContain("b = 2");
    expect(code()).not.toContain("a = 1");
  });

  it("ignores an answer that is late for a newer request, and says when the request failed", async () => {
    let first: (r: PythonReport) => void = () => {};
    ask = vi
      .fn()
      .mockImplementationOnce(() => new Promise<PythonReport>((r) => (first = r)))
      .mockImplementationOnce(async () => report({ files: [{ name: "new.py", code: "new = 1\n" }] }));
    const panel = make();
    panel.show();
    void panel.generate(); // Refresh while the first is on its way
    await flush();
    first(report({ files: [{ name: "old.py", code: "old = 1\n" }] }));
    await flush();
    expect(code()).toContain("new = 1");
    expect(status()).toContain("new.py");
    ask = vi.fn(async () => Promise.reject(new Error("no server")));
    await panel.generate();
    expect(root.querySelector(".py-headline")?.textContent).toBe("! The code could not be generated: no server");
  });

  it("starts with the docstring above the code collapsed, and all of the code is still there to copy", async () => {
    const licence = '"""\nThis file is part of NEST.\n\nCopyright.\n"""\n\nimport math\n\nclass Neuron_m:\n    pass\n';
    ask = vi.fn(async () => report({ files: [{ name: "m.py", code: licence }] }));
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const panel = make();
    panel.show();
    await flush();
    expect(code()).not.toContain("Copyright");
    expect(code()).toContain("class Neuron_m:");
    expect(root.querySelector(".cm-foldPlaceholder")).not.toBeNull();
    root.querySelectorAll<HTMLButtonElement>(".py-btn")[1].click();
    await flush();
    expect(writeText).toHaveBeenCalledWith(licence); // the copy is the whole file
  });

  it("puts the code on the clipboard", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const panel = make();
    panel.show();
    await flush();
    root.querySelectorAll<HTMLButtonElement>(".py-btn")[1].click();
    await flush();
    expect(writeText).toHaveBeenCalledWith("class Neuron_m:\n    pass\n");
    expect(status()).toContain("copied");
  });
});
