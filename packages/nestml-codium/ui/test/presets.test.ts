// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, type Preset } from "../src/api";
import { parameterRows } from "../src/parameters-model";
import { PresetsBar, type PresetsHost } from "../src/presets-bar";
import { applicationOf, matches, presetValues } from "../src/presets-model";

const TEXT =
  "model m:\n    state:\n        V_m mV = -70 mV\n    parameters:\n        tau_m ms = 10 ms  # membrane\n" +
  "        C_m pF = 250 pF\n        n integer = 3\n        E_L mV = V_m + 1 mV\n";

describe("what a preset takes and gives back", () => {
  it("is the numbers of the parameters as written: not the state, not an expression", () => {
    expect(presetValues(parameterRows(TEXT))).toEqual({ tau_m: "10 ms", C_m: "250 pF", n: "3" });
  });

  it("writes its values into their lines, keeping comments, and leaves the rest alone", () => {
    const done = applicationOf(TEXT, parameterRows(TEXT), { name: "p", values: { tau_m: "30 ms", C_m: "250 pF" } });
    expect(done.applied).toBe(2);
    expect(done.missing).toEqual([]);
    expect(done.changes).toEqual([{ line: 4, text: "        tau_m ms = 30 ms  # membrane" }]); // C_m is so already
  });

  it("says which of its values the model has not got as a number", () => {
    const done = applicationOf(TEXT, parameterRows(TEXT), { name: "p", values: { gone: "1", E_L: "2 mV", n: "5" } });
    expect(done).toMatchObject({ applied: 1, missing: ["gone", "E_L"] });
  });

  it("matches the text when every value it names is there and equal", () => {
    const rows = parameterRows(TEXT);
    expect(matches(rows, { name: "p", values: { tau_m: "10 ms" } })).toBe(true);
    expect(matches(rows, { name: "p", values: { tau_m: "11 ms" } })).toBe(false);
    expect(matches(rows, { name: "p", values: { gone: "1" } })).toBe(false);
  });
});

describe("the bar of presets", () => {
  let text: string;
  let model: string | null;
  let readOnly: boolean;
  let stored: Preset[];
  const backend = {
    presets: vi.fn(async () => stored.map((p) => ({ ...p }))),
    savePreset: vi.fn(async (_id: string, name: string, values: Record<string, string>, overwrite?: boolean) => {
      if (stored.some((p) => p.name === name) && !overwrite) throw new ApiError(409, "conflict", "there is one");
      stored = [...stored.filter((p) => p.name !== name), { name, values }];
      return { name, values };
    }),
    deletePreset: vi.fn(async (_id: string, name: string) => {
      stored = stored.filter((p) => p.name !== name);
    }),
  };
  const status = vi.fn();
  let ask: ReturnType<typeof vi.fn>;
  let confirm: ReturnType<typeof vi.fn>;
  let apply: ReturnType<typeof vi.fn>;
  let root: HTMLElement;
  const host = (): PresetsHost => ({
    modelId: () => model,
    text: () => text,
    rows: () => parameterRows(text),
    apply: (changes) => {
      apply(changes);
      const lines = text.split("\n");
      for (const c of changes) lines[c.line] = c.text;
      text = lines.join("\n");
    },
    readOnly: () => readOnly,
    status,
    ask,
    confirm,
  });
  const make = async () => {
    const bar = new PresetsBar(root, backend, host());
    await bar.load();
    return bar;
  };
  const pick = () => root.querySelector("select") as HTMLSelectElement;
  const [saveButton, deleteButton] = [0, 1].map((i) => () => root.querySelectorAll("button")[i]);
  const options = () => [...pick().options].map((o) => o.textContent);
  const choose = (name: string) => {
    pick().value = name;
    pick().dispatchEvent(new Event("change"));
  };
  const flush = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };

  beforeEach(() => {
    text = TEXT;
    model = "m";
    readOnly = false;
    stored = [{ name: "slow", values: { tau_m: "30 ms" } }];
    Object.values(backend).forEach((m) => m.mockClear());
    status.mockClear();
    ask = vi.fn(() => "mine");
    confirm = vi.fn(() => true);
    apply = vi.fn();
    root = document.createElement("div");
    document.body.replaceChildren(root);
  });

  it("lists the presets of the model, with none shown when the values are of none", async () => {
    await make();
    expect(options()).toEqual(["Presets…", "slow"]);
    expect(pick().value).toBe("");
    expect(deleteButton().disabled).toBe(true);
    expect(saveButton().disabled).toBe(false);
  });

  it("writes the values of a chosen preset into the text as one edit and shows it as the one of these values", async () => {
    const bar = await make();
    choose("slow");
    expect(apply).toHaveBeenCalledTimes(1);
    expect(text).toContain("tau_m ms = 30 ms  # membrane");
    expect(pick().value).toBe("slow");
    expect(status).toHaveBeenLastCalledWith("preset slow: 1 value");
    text = text.replace("30 ms", "31 ms"); // edited by hand
    bar.update();
    expect(pick().value).toBe(""); // no longer these values; choosing it again puts them back
    expect(deleteButton().disabled).toBe(false); // but Delete still means the one chosen
    expect(deleteButton().title).toBe("Delete the preset slow");
    choose("slow");
    expect(text).toContain("tau_m ms = 30 ms");
  });

  it("keeps the current values under a name, asks before replacing one, and reads the list again", async () => {
    await make();
    saveButton().click();
    await flush();
    expect(backend.savePreset).toHaveBeenCalledWith("m", "mine", { tau_m: "10 ms", C_m: "250 pF", n: "3" });
    expect(options()).toContain("mine");
    expect(pick().value).toBe("mine");
    ask.mockReturnValue("slow");
    confirm.mockReturnValue(false);
    saveButton().click();
    await flush();
    expect(confirm).toHaveBeenLastCalledWith("Replace the preset slow?");
    expect(stored.find((p) => p.name === "slow")?.values).toEqual({ tau_m: "30 ms" }); // not replaced
    confirm.mockReturnValue(true);
    saveButton().click();
    await flush();
    expect(stored.find((p) => p.name === "slow")?.values.tau_m).toBe("10 ms");
  });

  it("does nothing when no name is given", async () => {
    await make();
    ask.mockReturnValue(null);
    saveButton().click();
    await flush();
    expect(backend.savePreset).not.toHaveBeenCalled();
  });

  it("deletes the chosen preset after asking", async () => {
    await make();
    choose("slow");
    confirm.mockReturnValue(false);
    deleteButton().click();
    await flush();
    expect(backend.deletePreset).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    deleteButton().click();
    await flush();
    expect(backend.deletePreset).toHaveBeenCalledWith("m", "slow");
    expect(options()).toEqual(["No presets yet"]);
  });

  it("is off for a text that is not saved, and reads the list of another model when one is opened", async () => {
    const bar = await make();
    model = null;
    bar.update(); // a new model: no load was asked for
    await flush();
    expect(options()).toEqual(["Presets: save the model first"]);
    expect(pick().disabled && saveButton().disabled && deleteButton().disabled).toBe(true);
    model = "other";
    stored = [];
    bar.update();
    await flush();
    expect(backend.presets).toHaveBeenLastCalledWith("other");
    expect(options()).toEqual(["No presets yet"]);
  });

  it("does not write into a version that is read-only", async () => {
    readOnly = true;
    await make();
    expect(pick().disabled).toBe(true);
    choose("slow");
    expect(apply).not.toHaveBeenCalled();
  });

  it("says why a preset could not be saved", async () => {
    await make();
    backend.savePreset.mockRejectedValueOnce(new ApiError(400, "invalid", "a preset name has 1 to 40 letters"));
    saveButton().click();
    await flush();
    expect(status).toHaveBeenLastCalledWith("preset not saved: a preset name has 1 to 40 letters");
  });

  it("shows names as text only", async () => {
    stored = [{ name: "<img src=x>", values: { tau_m: "1 ms" } }];
    await make();
    expect(root.querySelector("img")).toBeNull();
    expect(options()).toContain("<img src=x>");
  });
});
