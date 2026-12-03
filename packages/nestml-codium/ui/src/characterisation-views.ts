// The buttons that choose the view of the Characterisation tab: the behaviour of the synapses, the stimuli.

import { VIEWS, type Groups, type ViewId } from "./characterisation-groups";
import { el } from "./dom";

/** The row of buttons; *changed* is called after a click that chose another view. */
export function viewBar(groups: Groups, changed: () => void): HTMLElement {
  const bar = el("div", "ch-views");
  bar.setAttribute("role", "tablist");
  const buttons = new Map<ViewId, HTMLButtonElement>();
  const mark = () =>
    buttons.forEach((b, id) => {
      b.setAttribute("aria-selected", String(id === groups.view));
      b.classList.toggle("selected", id === groups.view);
    });
  for (const view of VIEWS) {
    const b = el("button", "ch-view", view.title);
    b.type = "button";
    b.dataset.view = view.id;
    b.setAttribute("role", "tab");
    b.addEventListener("click", () => {
      if (view.id === groups.view) return;
      groups.setView(view.id);
      mark();
      changed();
    });
    buttons.set(view.id, b);
    bar.append(b);
  }
  mark();
  return bar;
}
