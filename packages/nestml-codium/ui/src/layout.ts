// The page frame: an activity bar at the left edge (one icon per explorer; the icon of the open one closes it) and
// two resizable panels (the explorer at the left, the findings at the right). A width is dragged, or set with the
// arrow keys on the focused bar; a double click goes back to the default. Choices are kept in localStorage (where
// that is blocked they last as long as the page).

export const PANEL_KEY = "nestml-codium-left-panel";
export const NAV_WIDTH_KEY = "nestml-codium-nav-width";
export const SIDE_WIDTH_KEY = "nestml-codium-side-width";
export const MIN_PANEL = 140;
export const MIN_EDITOR = 280;
const STEP = 16;

export type Explorer = "models" | "library";
export type LeftPanel = Explorer | "none";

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

/** The saved panel: the models unless the library was chosen or the panel closed. */
export function parsePanel(stored: string | null): LeftPanel {
  return stored === "library" || stored === "none" ? stored : "models";
}

/** What an icon does: opens its explorer, or closes the panel when it is the one open. */
export function afterClick(open: LeftPanel, clicked: Explorer): LeftPanel {
  return open === clicked ? "none" : clicked;
}

/** *width* limited to *min* and to what leaves the editor its room in a row of *total* pixels. */
export function clampWidth(width: number, total: number, min = MIN_PANEL, minEditor = MIN_EDITOR): number {
  return Math.round(Math.min(Math.max(width, min), Math.max(min, total - minEditor)));
}

/** The saved width, or null when it is missing or not sensible. */
export function parseWidth(stored: string | null, min = MIN_PANEL): number | null {
  const value = Number(stored);
  return stored !== null && Number.isFinite(value) && value >= min && value <= 10_000 ? value : null;
}

export class ActivityBar {
  private panel: LeftPanel = parsePanel(read(PANEL_KEY));

  constructor(
    private readonly main: HTMLElement,
    private readonly onOpen: (panel: Explorer) => void,
  ) {
    for (const name of ["models", "library"] as const) {
      document.getElementById(`activity-${name}`)?.addEventListener("click", () => {
        this.panel = afterClick(this.panel, name);
        write(PANEL_KEY, this.panel === "models" ? null : this.panel);
        this.apply();
      });
    }
    this.apply();
  }

  private apply(): void {
    this.main.classList.toggle("nav-closed", this.panel === "none");
    for (const name of ["models", "library"] as const) {
      document.getElementById(`activity-${name}`)?.setAttribute("aria-pressed", String(this.panel === name));
      const section = document.getElementById(`panel-${name}`);
      if (section) section.hidden = this.panel !== name;
    }
    if (this.panel !== "none") this.onOpen(this.panel);
  }
}

export type Edge = "left" | "right" | "bottom";
const MIN_EDITOR_HEIGHT = 140;
const MIN_BOTTOM = 120;

/**
 * One draggable bar: it sets the CSS variable *cssVar* on main to the size of the panel it borders: the width of a
 * panel at the left or right edge, the height of a panel at the bottom. *active* says when the bar works for this
 * resizer (two of them share the bar of the right panel: one while it is at the right, one while it is below).
 */
export class Resizer {
  constructor(
    private readonly main: HTMLElement,
    private readonly bar: HTMLElement,
    private readonly panel: HTMLElement,
    private readonly cssVar: string,
    private readonly key: string,
    private readonly edge: Edge,
    private readonly active: () => boolean = () => true,
  ) {
    const saved = parseWidth(read(key), this.min);
    if (saved !== null) main.style.setProperty(cssVar, `${saved}px`);
    bar.addEventListener("pointerdown", (e) => this.active() && this.drag(e));
    bar.addEventListener("dblclick", () => this.active() && this.reset());
    bar.addEventListener("keydown", (e) => this.active() && this.keyDown(e));
  }

  private get min(): number {
    return this.edge === "bottom" ? MIN_BOTTOM : MIN_PANEL;
  }

  private set(size: number): void {
    const bottom = this.edge === "bottom";
    const total = bottom ? this.main.clientHeight : this.main.clientWidth;
    const clamped = clampWidth(size, total, this.min, bottom ? MIN_EDITOR_HEIGHT : MIN_EDITOR);
    this.main.style.setProperty(this.cssVar, `${clamped}px`);
    write(this.key, String(clamped));
  }

  private reset(): void {
    this.main.style.removeProperty(this.cssVar);
    write(this.key, null);
  }

  private drag(e: PointerEvent): void {
    e.preventDefault();
    this.bar.setPointerCapture(e.pointerId);
    this.main.classList.add("resizing");
    const move = (m: PointerEvent): void => {
      const rect = this.panel.getBoundingClientRect();
      this.set(
        this.edge === "left"
          ? m.clientX - rect.left
          : this.edge === "right"
            ? rect.right - m.clientX
            : rect.bottom - m.clientY,
      );
    };
    const stop = (): void => {
      this.main.classList.remove("resizing");
      this.bar.removeEventListener("pointermove", move);
      this.bar.removeEventListener("pointerup", stop);
      this.bar.removeEventListener("pointercancel", stop);
    };
    this.bar.addEventListener("pointermove", move);
    this.bar.addEventListener("pointerup", stop);
    this.bar.addEventListener("pointercancel", stop);
  }

  private keyDown(e: KeyboardEvent): void {
    const [grow, shrink] =
      this.edge === "left"
        ? ["ArrowRight", "ArrowLeft"]
        : this.edge === "right"
          ? ["ArrowLeft", "ArrowRight"]
          : ["ArrowUp", "ArrowDown"]; // towards the editor
    if (e.key !== grow && e.key !== shrink) return;
    e.preventDefault();
    const rect = this.panel.getBoundingClientRect();
    const now = this.edge === "bottom" ? rect.height : rect.width;
    this.set(now + (e.key === grow ? STEP : -STEP) * (e.shiftKey ? 4 : 1));
  }
}
