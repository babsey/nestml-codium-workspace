// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Preset } from "../src/api";
import { parameterRows } from "../src/parameters-model";
import { PresetChips } from "../src/preset-chips";

const TEXT = "model m:\n    parameters:\n        tau_m ms = 10 ms\n        C_m pF = 250 pF\n";

describe("the preset chips", () => {
  let text: string;
  let model: string | null;
  let readOnly: boolean;
  let stored: Preset[];
  const backend = { presets: vi.fn(async () => stored) };
  const applied = vi.fn();
  const status = vi.fn();
  let root: HTMLElement;
  const make = async () => {
    const chips = new PresetChips(root, backend, {
      modelId: () => model,
      text: () => text,
      rows: () => parameterRows(text),
      apply: (changes) => {
        const lines = text.split("\n");
        for (const c of changes) lines[c.line] = c.text;
        text = lines.join("\n");
      },
      readOnly: () => readOnly,
      status,
      applied,
    });
    await chips.load();
    return chips;
  };
  const buttons = () => [...root.querySelectorAll("button")];
  const pressed = () => buttons().map((b) => `${b.textContent}:${b.getAttribute("aria-pressed")}`);
  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };

  beforeEach(() => {
    text = TEXT;
    model = "m";
    readOnly = false;
    stored = [
      { name: "base", values: { tau_m: "10 ms" } },
      { name: "slow", values: { tau_m: "30 ms" } },
    ];
    backend.presets.mockClear();
    applied.mockClear();
    root = document.createElement("div");
    document.body.replaceChildren(root);
  });

  it("are one chip for each preset, the one whose values the text has pressed", async () => {
    await make();
    expect(pressed()).toEqual(["base:true", "slow:false"]);
    expect(root.hidden).toBe(false);
  });

  it("write the values of a clicked preset into the text and say that it changed", async () => {
    await make();
    buttons()[1].click();
    expect(text).toContain("tau_m ms = 30 ms");
    expect(applied).toHaveBeenCalledTimes(1);
    expect(status).toHaveBeenLastCalledWith("preset slow: 1 value");
    expect(pressed()).toEqual(["base:false", "slow:true"]);
    buttons()[1].click(); // these values already: nothing is made again
    expect(applied).toHaveBeenCalledTimes(1);
  });

  it("follow an edit of the text", async () => {
    const chips = await make();
    text = text.replace("10 ms", "12 ms");
    chips.update();
    expect(pressed()).toEqual(["base:false", "slow:false"]);
  });

  it("are not shown without presets, or for a text that is not saved, and change with the model", async () => {
    const chips = await make();
    model = null;
    chips.update();
    await flush();
    expect(root.hidden).toBe(true);
    expect(buttons()).toHaveLength(0);
    model = "other";
    stored = [];
    chips.update();
    await flush();
    expect(root.hidden).toBe(true);
    expect(backend.presets).toHaveBeenLastCalledWith("other");
  });

  it("do nothing for a read-only version", async () => {
    readOnly = true;
    await make();
    expect(buttons().every((b) => b.disabled)).toBe(true);
    buttons()[1].click();
    expect(text).toBe(TEXT);
    expect(applied).not.toHaveBeenCalled();
  });

  it("show names as text only", async () => {
    stored = [{ name: "<img src=x>", values: { tau_m: "1 ms" } }];
    await make();
    expect(root.querySelector("img")).toBeNull();
    expect(buttons()[0].textContent).toBe("<img src=x>");
  });
});
