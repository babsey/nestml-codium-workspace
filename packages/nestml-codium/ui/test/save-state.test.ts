import { describe, expect, it } from "vitest";
import { saveState, savesInPlace } from "../src/save-state";

const facts = { saved: true, readOnly: false, dirty: false, renamed: false };

describe("saveState", () => {
  it("Save is off while nothing changed, New version is on", () => {
    expect(saveState(facts)).toEqual({ save: false, newVersion: true });
  });
  it("Save is on with unsaved changes or a new name", () => {
    expect(saveState({ ...facts, dirty: true }).save).toBe(true);
    expect(saveState({ ...facts, renamed: true }).save).toBe(true);
  });
  it("an older version is read-only: both are off", () => {
    expect(saveState({ ...facts, readOnly: true, dirty: true })).toEqual({ save: false, newVersion: false });
  });
  it("a model that was never saved can be saved, but has no version to make a new one of", () => {
    expect(saveState({ ...facts, saved: false })).toEqual({ save: true, newVersion: false });
  });
});

describe("savesInPlace", () => {
  const base = { saved: true, renamed: false, hasHash: true, asNewVersion: false };
  it("rewrites the open version", () => expect(savesInPlace(base)).toBe(true));
  it("makes a new version for New version, a new name, an unsaved model or an old text edited as new", () => {
    expect(savesInPlace({ ...base, asNewVersion: true })).toBe(false);
    expect(savesInPlace({ ...base, renamed: true })).toBe(false);
    expect(savesInPlace({ ...base, saved: false })).toBe(false);
    expect(savesInPlace({ ...base, hasHash: false })).toBe(false);
  });
});
