// The tabs of the right panel (Findings, Parameters), as the icon bar of nest-codium: a click on a tab of a closed
// panel opens the panel on it, a click on the tab that is open closes the panel (only the bar stays), a click on
// another tab switches. The open tab and whether the panel is open are kept in the browser (localStorage; where
// that is blocked they last as long as the page). The `panel-closed` class of main is what the style sheet reads.

export const TAB_KEY = "nestml-codium-side-tab";
export const OPEN_KEY = "nestml-codium-panel-open";
export type TabName = "findings" | "parameters" | "diagram" | "characterisation";
const NAMES: TabName[] = ["findings", "parameters", "diagram", "characterisation"];

export function parseTab(stored: string | null): TabName {
  return stored === "parameters" || stored === "diagram" || stored === "characterisation" ? stored : "findings";
}

/** What a click does: the tab that is open closes the panel, any other tab (or any tab of a closed panel) shows it. */
export function afterTabClick(
  current: TabName,
  clicked: TabName,
  panelOpen: boolean,
): { select: TabName; open: boolean } {
  if (!panelOpen) return { select: clicked, open: true };
  return clicked === current ? { select: current, open: false } : { select: clicked, open: true };
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* only the memory of the choice is lost */
  }
}

export class SideTabs {
  private current: TabName = parseTab(read(TAB_KEY));
  private open = read(OPEN_KEY) !== "0";

  constructor(
    private readonly main: HTMLElement,
    private readonly onShow: (tab: TabName) => void,
  ) {
    for (const name of NAMES) {
      const tab = document.getElementById(`tab-${name}`)!;
      tab.addEventListener("click", () => {
        const next = afterTabClick(this.current, name, this.open);
        this.current = next.select;
        this.open = next.open;
        write(TAB_KEY, this.current === "findings" ? null : this.current);
        write(OPEN_KEY, this.open ? null : "0");
        this.apply();
        window.dispatchEvent(new Event("resize")); // the bars re-measure
      });
      tab.addEventListener("keydown", (e) => {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : NAMES.length - 1;
        document.getElementById(`tab-${NAMES[(NAMES.indexOf(name) + step) % NAMES.length]}`)?.focus();
      });
    }
    this.apply();
  }

  /** Show a tab and open the panel (something happened that the user should see). */
  reveal(name: TabName): void {
    this.current = name;
    this.open = true;
    this.apply();
  }

  /** The tab that is shown. */
  get shown(): TabName {
    return this.current;
  }

  private apply(): void {
    this.main.classList.toggle("panel-closed", !this.open);
    for (const name of NAMES) {
      const on = name === this.current;
      const tab = document.getElementById(`tab-${name}`)!;
      tab.setAttribute("aria-selected", String(on));
      tab.tabIndex = on ? 0 : -1;
      document.getElementById(`panel-${name}`)!.hidden = !on;
    }
    this.onShow(this.current);
  }
}
