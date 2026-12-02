import { describe, expect, it } from "vitest";
import { OpenTabs, tabLabel } from "../src/open-tabs";

describe("OpenTabs", () => {
  it("opens a tab once and follows its version", () => {
    const tabs = new OpenTabs();
    tabs.ensure("a", 1, false);
    tabs.ensure("a", 2, false);
    expect(tabs.all).toHaveLength(1);
    expect(tabs.get("a")?.version).toBe(2);
    expect(tabLabel({ id: "a", version: 2 })).toBe("a_v2.nestml");
  });
  it("keeps a draft until it is taken", () => {
    const tabs = new OpenTabs();
    tabs.ensure("a", 1, false);
    tabs.stash("a", "text");
    expect(tabs.hasDraft("a")).toBe(true);
    expect(tabs.takeDraft("a")).toBe("text");
    expect(tabs.hasDraft("a")).toBe(false);
  });
  it("closing shows the tab to the right, else the left, else none", () => {
    const tabs = new OpenTabs();
    for (const id of ["a", "b", "c"]) tabs.ensure(id, 1, false);
    expect(tabs.close("b")).toBe("c");
    expect(tabs.close("c")).toBe("a");
    expect(tabs.close("a")).toBeNull();
  });
  it("closes the others and names the ones with unsaved text", () => {
    const tabs = new OpenTabs();
    for (const id of ["a", "b", "c"]) tabs.ensure(id, 1, false);
    tabs.stash("b", "x");
    expect(tabs.draftsExcept("a").map((t) => t.id)).toEqual(["b"]);
    tabs.closeOthers("a");
    expect(tabs.all.map((t) => t.id)).toEqual(["a"]);
  });
  it("prunes tabs of models that are gone", () => {
    const tabs = new OpenTabs();
    for (const id of ["a", "b"]) tabs.ensure(id, 1, false);
    tabs.prune(["b"]);
    expect(tabs.all.map((t) => t.id)).toEqual(["b"]);
  });
  it("keeps tabs but not drafts, and ignores a broken value", () => {
    const tabs = new OpenTabs();
    tabs.ensure("a", 2, true);
    tabs.stash("a", "secret");
    const again = new OpenTabs();
    again.restore(tabs.serialize());
    expect(again.get("a")).toEqual({ id: "a", version: 2, pinned: true, draft: null });
    const broken = new OpenTabs();
    broken.restore("{nope");
    broken.restore('[{"id": 3}, {"id": "x", "version": 0}]');
    expect(broken.all).toHaveLength(0);
  });
});
