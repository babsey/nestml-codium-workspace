// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ModelRow, fileName, listKey, renderModelList } from "../src/model-list";

const rows = (open = true): ModelRow[] => [
  {
    id: "alpha",
    latest: 2,
    state: "validated",
    selected: true,
    open,
    versions: [
      { version: 1, state: "sealed", selected: false },
      { version: 2, state: "validated", selected: true },
    ],
  },
  { id: "beta", latest: 1, state: "draft", selected: false, open: false, versions: null },
];

let tree: HTMLElement;
const handlers = { toggle: vi.fn(), open: vi.fn(), remove: vi.fn() };
const labels = () => [...tree.querySelectorAll<HTMLButtonElement>("button.label")];

beforeEach(() => {
  document.body.innerHTML = '<ul id="tree" role="tree"></ul>';
  tree = document.getElementById("tree")!;
  handlers.toggle.mockReset();
  handlers.open.mockReset();
  handlers.remove.mockReset();
});

describe("renderModelList", () => {
  it("shows a closed folder with its newest version and state, and the open one's files newest first", () => {
    renderModelList(tree, rows(), handlers);
    expect(labels().map((b) => b.querySelector(".name")?.textContent)).toEqual([
      "alpha",
      "alpha_v2.nestml",
      "alpha_v1.nestml",
      "beta",
    ]);
    expect(labels().map((b) => b.querySelector(".detail")?.textContent ?? null)).toEqual([null, null, null, "v1"]);
    expect(labels().map((b) => b.querySelector(".state")?.getAttribute("aria-label") ?? null)).toEqual([
      null, // the open folder: its files say it
      "validated",
      "sealed",
      "draft",
    ]);
    expect(fileName("alpha", 3)).toBe("alpha_v3.nestml");
  });

  it("shows the newest version and state of a folder when it is closed, and not when it is open", () => {
    renderModelList(tree, rows(false), handlers);
    expect(labels()[0].querySelector(".detail")?.textContent).toBe("v2");
    expect(labels()[0].querySelector(".state")?.getAttribute("aria-label")).toBe("validated");
    renderModelList(tree, rows(true), handlers);
    expect(labels()[0].querySelector(".detail")).toBeNull();
    expect(labels()[0].querySelector(".state")).toBeNull();
    expect(labels()[0].dataset.latest).toBe("2"); // still there for tools
  });

  it("marks the version on the screen, not its folder", () => {
    renderModelList(tree, rows(), handlers);
    const current = [...tree.querySelectorAll(".row.current")].map((r) => r.querySelector(".name")?.textContent);
    expect(current).toEqual(["alpha_v2.nestml"]);
  });

  it("a folder only opens and closes; a file opens that version (null for the newest)", () => {
    renderModelList(tree, rows(), handlers);
    labels()[0].click();
    expect(handlers.toggle).toHaveBeenCalledWith("alpha");
    expect(handlers.open).not.toHaveBeenCalled();
    labels()[2].click(); // v1
    expect(handlers.open).toHaveBeenCalledWith("alpha", 1);
    labels()[1].click(); // v2 is on the screen: nothing
    expect(handlers.open).toHaveBeenCalledTimes(1);
  });

  it("has a bin on every folder and every file, which asks to delete that one", () => {
    renderModelList(tree, rows(), handlers);
    const bins = [...tree.querySelectorAll<HTMLButtonElement>("button.remove")];
    expect(bins.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Delete the model alpha with all its versions",
      "Delete alpha_v2.nestml",
      "Delete alpha_v1.nestml",
      "Delete the model beta with all its versions",
    ]);
    bins[0].click();
    expect(handlers.remove).toHaveBeenLastCalledWith("alpha", null);
    bins[2].click();
    expect(handlers.remove).toHaveBeenLastCalledWith("alpha", 1);
    expect(handlers.open).not.toHaveBeenCalled();
  });

  it("says Loading while the versions of an open folder are not known", () => {
    const list = rows();
    list[1] = { ...list[1], open: true };
    renderModelList(tree, list, handlers);
    expect(tree.textContent).toContain("Loading…");
  });

  it("renders names as text, never as HTML", () => {
    renderModelList(tree, [{ ...rows()[1], id: "<img src=x onerror=alert(1)>" }], handlers);
    expect(tree.querySelector("img")).toBeNull();
  });

  it("keeps the focus on the same row when it is drawn again", () => {
    renderModelList(tree, rows(), handlers);
    labels()[2].focus();
    renderModelList(tree, rows(), handlers);
    expect((document.activeElement as HTMLElement).dataset.version).toBe("1");
  });
});

describe("listKey", () => {
  const press = (key: string, isOpen = false) => {
    const event = new KeyboardEvent("keydown", { key, cancelable: true });
    listKey(tree, event, handlers, () => isOpen);
  };
  it("moves with the arrows, opens with Right and closes with Left", () => {
    renderModelList(tree, rows(false), handlers);
    labels()[0].focus();
    press("ArrowRight");
    expect(handlers.toggle).toHaveBeenCalledWith("alpha");
    press("ArrowDown");
    expect(document.activeElement).toBe(labels()[1]);
    press("ArrowUp");
    expect(document.activeElement).toBe(labels()[0]);
    handlers.toggle.mockReset();
    press("ArrowLeft", true);
    expect(handlers.toggle).toHaveBeenCalledWith("alpha");
  });
  it("Delete asks to delete the focused folder or file", () => {
    renderModelList(tree, rows(), handlers);
    labels()[0].focus();
    press("Delete");
    expect(handlers.remove).toHaveBeenLastCalledWith("alpha", null);
    labels()[2].focus();
    press("Delete");
    expect(handlers.remove).toHaveBeenLastCalledWith("alpha", 1);
  });
  it("Left on a file goes to its folder", () => {
    renderModelList(tree, rows(), handlers);
    labels()[2].focus();
    press("ArrowLeft", true);
    expect(document.activeElement).toBe(labels()[0]);
  });
});
