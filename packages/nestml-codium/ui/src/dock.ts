// Where the right panel sits: at the right of the editor or under it. Three icons choose: "right", "bottom", or
// "auto", which picks by the page width (under AUTO_BOTTOM_PX the panel goes to the bottom). On a narrow page
// (NARROW_PX, as in layout CSS) it is always under the editor. The choice is kept in localStorage.

export const DOCK_KEY = "nestml-codium-dock";
export const AUTO_BOTTOM_PX = 1100;
export const NARROW_PX = 800;

export type DockMode = "auto" | "right" | "bottom";
export type DockPlace = "right" | "bottom";
const MODES: DockMode[] = ["auto", "right", "bottom"];

export function parseDock(stored: string | null): DockMode {
  return stored === "right" || stored === "bottom" ? stored : "auto";
}

/** Where the panel sits for *mode* on a page *width* pixels wide. */
export function placeFor(mode: DockMode, width: number): DockPlace {
  if (width <= NARROW_PX) return "bottom";
  if (mode === "auto") return width < AUTO_BOTTOM_PX ? "bottom" : "right";
  return mode;
}

export class Dock {
  private mode: DockMode;

  constructor(private readonly main: HTMLElement) {
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(DOCK_KEY);
    } catch {
      /* blocked */
    }
    this.mode = parseDock(stored);
    for (const mode of MODES) {
      document.getElementById(`dock-${mode}`)?.addEventListener("click", () => {
        this.mode = mode;
        try {
          if (mode === "auto") localStorage.removeItem(DOCK_KEY);
          else localStorage.setItem(DOCK_KEY, mode);
        } catch {
          /* only the memory of the choice is lost */
        }
        this.apply();
      });
    }
    window.addEventListener("resize", () => this.apply());
    this.apply();
  }

  private apply(): void {
    const place = placeFor(this.mode, window.innerWidth);
    this.main.classList.toggle("dock-bottom", place === "bottom");
    for (const mode of MODES) {
      document.getElementById(`dock-${mode}`)?.setAttribute("aria-pressed", String(this.mode === mode));
    }
    document.getElementById("dock-auto")?.setAttribute("title", `Panel position by page width (now at the ${place})`);
  }
}
