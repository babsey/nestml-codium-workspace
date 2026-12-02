// The strip of tabs above the editor: one tab per open model, like the tabs of a code editor. It draws what the host
// gives it and tells the host what the user did; it opens and closes nothing itself. Labels are model ids: set with
// textContent only.

export interface TabItem {
  id: string;
  label: string;
  title?: string;
  selected?: boolean;
  dirty?: boolean; // a dot after the label: there are unsaved changes
}

export interface TabHandlers {
  select(id: string): void;
  close(id: string): void;
  closeOthers(): void;
}

const SVG_NS = "http://www.w3.org/2000/svg";

function svg(path: string): SVGElement {
  const el = document.createElementNS(SVG_NS, "svg");
  el.setAttribute("viewBox", "0 0 24 24");
  el.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(SVG_NS, "path");
  p.setAttribute("d", path);
  el.append(p);
  return el;
}

const CROSS = "M18 6 6 18M6 6l12 12";
const CLOSE_OTHERS = "M11 12H3M16 6H3M16 18H3M19 10l-4 4M15 10l4 4";

/** Fill *strip* with a tab for each item; the strip is hidden while there are none. */
export function renderTabs(strip: HTMLElement, items: TabItem[], handlers: TabHandlers): void {
  strip.hidden = items.length === 0;
  let list = strip.querySelector<HTMLElement>(".tablist");
  let others = strip.querySelector<HTMLButtonElement>(".closeothers");
  if (!list || !others) {
    list = document.createElement("div");
    list.className = "tablist";
    list.setAttribute("role", "tablist");
    list.setAttribute("aria-label", "Open models");
    list.addEventListener("keydown", (e) => tabKey(list!, e, handlers));
    others = document.createElement("button");
    others.type = "button";
    others.className = "closeothers";
    others.title = "Close all other tabs (the model on the screen stays)";
    others.setAttribute("aria-label", "Close all other tabs");
    others.append(svg(CLOSE_OTHERS));
    others.addEventListener("click", () => handlers.closeOthers());
    strip.replaceChildren(list, others);
  }
  others.disabled = items.length <= 1; // nothing else is open
  list.replaceChildren(
    ...items.map((item) => {
      const tab = document.createElement("div");
      tab.className = "tab";
      tab.setAttribute("role", "presentation");
      tab.setAttribute("aria-selected", String(!!item.selected));
      tab.dataset.id = item.id;
      const main = document.createElement("button");
      main.type = "button";
      main.className = "main";
      main.setAttribute("role", "tab");
      main.setAttribute("aria-selected", String(!!item.selected));
      main.tabIndex = item.selected ? 0 : -1;
      main.title = item.title ?? item.label;
      const label = document.createElement("span");
      label.className = "label";
      label.textContent = item.label;
      main.append(label);
      if (item.dirty) {
        const dot = document.createElement("span");
        dot.className = "dot";
        dot.title = "Unsaved changes";
        main.append(dot);
      }
      main.addEventListener("click", () => handlers.select(item.id));
      main.addEventListener("auxclick", (e) => e.button === 1 && handlers.close(item.id)); // the middle button closes
      const close = document.createElement("button");
      close.type = "button";
      close.className = "close";
      close.tabIndex = -1;
      close.setAttribute("aria-label", `Close ${item.label}`);
      close.title = "Close";
      close.append(svg(CROSS));
      close.addEventListener("click", () => handlers.close(item.id));
      tab.append(main, close);
      return tab;
    }),
  );
}

/** Left and Right move between the tabs, Home and End go to the first and last, Delete closes. */
function tabKey(list: HTMLElement, event: KeyboardEvent, handlers: TabHandlers): void {
  const tabs = [...list.querySelectorAll<HTMLButtonElement>("button.main")];
  const at = tabs.indexOf(document.activeElement as HTMLButtonElement);
  if (at < 0) return;
  const to =
    event.key === "ArrowRight"
      ? at + 1
      : event.key === "ArrowLeft"
        ? at - 1
        : event.key === "Home"
          ? 0
          : event.key === "End"
            ? tabs.length - 1
            : null;
  if (to !== null) {
    event.preventDefault();
    tabs[(to + tabs.length) % tabs.length]?.focus();
  } else if (event.key === "Delete") {
    const id = (tabs[at].parentElement as HTMLElement).dataset.id;
    if (id) handlers.close(id);
  }
}
