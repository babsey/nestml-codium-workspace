// @vitest-environment jsdom
// The views of the Characterisation tab: the figures of one view are shown, the others are hidden and not made.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GROUPS, Groups, VIEW_KEY } from "../src/characterisation-groups";
import { viewBar } from "../src/characterisation-views";
import { el } from "../src/dom";

const make = () => new Groups(() => el("div"));
const hiddenParts = (g: Groups) =>
  [...g.element.querySelectorAll<HTMLElement>(".ch-group")].filter((d) => d.hidden).map((d) => d.dataset.part);

describe("views", () => {
  beforeEach(() => localStorage.clear());

  it("start with the synapse figures; the stimuli are hidden and are not made", () => {
    const groups = make();
    expect(groups.view).toBe("synapse");
    expect(hiddenParts(groups)).toEqual(GROUPS.filter((g) => g.view !== "synapse").map((g) => g.id));
    expect(groups.isOpen("psp")).toBe(true);
    expect(groups.isOpen("fi")).toBe(false); // open, but in another view
  });

  it("another view shows its figures, hides the others, and is remembered", () => {
    const groups = make();
    groups.setView("stimuli");
    expect(groups.isOpen("fi")).toBe(true);
    expect(groups.isOpen("psp")).toBe(false);
    expect(localStorage.getItem(VIEW_KEY)).toBe("stimuli");
    expect(make().view).toBe("stimuli"); // after a reload
  });

  it("a view that is not known is not taken from the browser", () => {
    localStorage.setItem(VIEW_KEY, "<img>");
    expect(make().view).toBe("synapse");
  });

  it("the buttons choose the view, mark it, and tell the panel once", () => {
    const groups = make();
    const changed = vi.fn();
    const bar = viewBar(groups, changed);
    const [synapse, stimuli] = [...bar.querySelectorAll<HTMLButtonElement>("button.ch-view")];
    expect(synapse.getAttribute("aria-selected")).toBe("true");
    stimuli.click();
    expect(groups.view).toBe("stimuli");
    expect(stimuli.classList.contains("selected") && !synapse.classList.contains("selected")).toBe(true);
    stimuli.click(); // the view that is shown: nothing to do
    expect(changed).toHaveBeenCalledTimes(1);
  });
});
