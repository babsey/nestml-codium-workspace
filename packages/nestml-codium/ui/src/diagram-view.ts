// The Diagram tab: the workflow of the model as an SVG (boxes and arrows from diagram-layout.ts) on a stage that can be
// dragged and zoomed (diagram-viewport.ts): drag to move, wheel or pinch to zoom, + - 0 and Shift+arrows from the keyboard,
// "Fit" shows it whole. A click, or Enter, on a box goes to its line in the editor. Every name and expression is model text: set with textContent only (SVG text nodes, <title>).

import { Diagram, buildDiagram, owners } from "./diagram-model";
import { Direction, Layout, layoutDiagram, measure } from "./diagram-layout";
import { toMermaid } from "./diagram-mermaid";
import { Drawn, drawDiagram, highlightEdges, placeNode, updateEdges } from "./diagram-svg";
import { View, fitView, panBy, wheelFactor, zoomAt } from "./diagram-viewport";

export { cut } from "./diagram-svg";

const SPLIT_KEY = "nestml-codium-diagram-split";
const DETAILS_KEY = "nestml-codium-diagram-details";
const DIRECTION_KEY = "nestml-codium-diagram-direction";
const STEP = 1.25; // one press of + or -
const PAN_STEP = 48; // one press of an arrow key
const NUDGE = 16; // one press of Alt+arrow on a box
const DRAG_PX = 4; // moved less than this: it was a click

function readSplit(): boolean {
  try {
    return localStorage.getItem(SPLIT_KEY) === "1";
  } catch {
    return false;
  }
}

function readDetails(): boolean {
  try {
    return localStorage.getItem(DETAILS_KEY) !== "0"; // on unless it was turned off
  } catch {
    return true;
  }
}

function readDirection(): Direction {
  try {
    return localStorage.getItem(DIRECTION_KEY) === "LR" ? "LR" : "TB";
  } catch {
    return "TB";
  }
}

export class DiagramView {
  private layout: Layout | null = null;
  private view: View = { k: 1, tx: 0, ty: 0 };
  private split = readSplit(); // one box per variable of the state and the parameters
  private details = readDetails(); // types and values of the inputs, the state and the parameters, or only their names
  private direction = readDirection(); // top-down or left-right
  private diagram: Diagram | null = null;
  private text = "";
  private fit = true; // follows the panel's size and the drawing's, until the user pans or zooms
  private drawn: Drawn | null = null;
  private readonly manual = new Map<string, { x: number; y: number }>(); // boxes the user moved
  private modelKey = "";
  private grab: { id: string; x: number; y: number; px: number; py: number } | null = null; // a box being dragged
  private readonly stage: HTMLElement;
  private readonly note: HTMLElement;
  private readonly fitButton: HTMLButtonElement;
  private readonly splitButton: HTMLButtonElement;
  private readonly detailsButton: HTMLButtonElement;
  private readonly resetButton: HTMLButtonElement;
  private readonly directionButton: HTMLButtonElement;
  private readonly copyButton: HTMLButtonElement;
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private dragged = false;

  constructor(
    private readonly root: HTMLElement,
    private readonly onJump: (line: number) => void,
  ) {
    const bar = document.createElement("div");
    bar.className = "dg-bar";
    this.fitButton = this.button("Fit", "Show the whole diagram (0, or a double click)", () => this.setFit());
    bar.append(
      this.button("−", "Zoom out (-)", () => this.zoom(1 / STEP)),
      this.button("+", "Zoom in (+)", () => this.zoom(STEP)),
      this.fitButton,
      this.button("100%", "Show the diagram at full size", () => this.zoomTo(1)),
    );
    this.splitButton = this.button(
      "Split",
      "One box for every variable of the state, every parameter and every equation, instead of one box each",
      () => this.setSplit(!this.split),
    );
    this.detailsButton = this.button(
      "Details",
      "Show the type and the value of the inputs, the state and the parameters, or only their names",
      () => this.setDetails(!this.details),
    );
    this.resetButton = this.button("Reset layout", "Put the boxes back where the diagram puts them", () =>
      this.resetLayout(),
    );
    this.resetButton.hidden = true;
    this.directionButton = this.button(
      "Left-right",
      "Draw the flow from left to right instead of from top to bottom",
      () => this.setDirection(this.direction === "LR" ? "TB" : "LR"),
    );
    this.copyButton = this.button(
      "Copy Mermaid",
      "Copy the diagram as Mermaid flowchart text, for docs and READMEs",
      () => void this.copyMermaid(),
    );
    bar.append(this.splitButton, this.detailsButton, this.directionButton, this.resetButton, this.copyButton);
    const hint = document.createElement("span");
    hint.className = "dg-hint";
    hint.textContent = "Drag to move · drag a box · scroll to zoom";
    bar.append(hint);
    this.note = document.createElement("p");
    this.note.className = "dg-note";
    this.stage = document.createElement("div");
    this.stage.className = "dg-stage";
    this.stage.tabIndex = 0; // the keys (+ - 0, Shift+arrows) need somewhere to go
    this.stage.setAttribute("role", "group");
    this.stage.setAttribute("aria-label", "Diagram: drag to move, scroll or press + and - to zoom, 0 to fit");
    root.append(bar, this.note, this.stage);
    this.listen();
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => this.fit && this.refit()).observe(this.stage);
    this.syncButtons();
  }

  /** Redraw from the model's text; the view stays where the user left it, unless it follows the drawing (Fit). */
  update(text: string, modelKey = ""): void {
    if (modelKey !== this.modelKey) this.manual.clear(); // another model: its boxes are somewhere else
    this.modelKey = modelKey;
    this.text = text;
    const diagram = buildDiagram(text, { split: this.split, details: this.details });
    this.diagram = diagram;
    this.layout = diagram.nodes.length
      ? layoutDiagram(diagram, { direction: this.direction, manual: this.manual })
      : null;
    this.resetButton.hidden = this.manual.size === 0;
    this.note.hidden = this.layout !== null;
    this.note.textContent = "Nothing to draw yet: the model has no blocks (parameters, state, equations, update ...).";
    this.draw();
    if (this.fit) this.refit();
  }

  /** The scale and offset now, for tests and for anything that wants to know. */
  get current(): View {
    return { ...this.view };
  }

  private button(label: string, title: string, onClick: () => void): HTMLButtonElement {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "dg-btn";
    b.textContent = label;
    b.title = title;
    b.setAttribute("aria-label", title);
    b.addEventListener("click", onClick);
    return b;
  }

  private syncButtons(): void {
    this.fitButton.setAttribute("aria-pressed", String(this.fit));
    this.splitButton.setAttribute("aria-pressed", String(this.split));
    this.detailsButton.setAttribute("aria-pressed", String(this.details));
    this.directionButton.setAttribute("aria-pressed", String(this.direction === "LR"));
  }

  private setDirection(direction: Direction): void {
    this.direction = direction;
    try {
      localStorage.setItem(DIRECTION_KEY, direction);
    } catch {
      /* only the memory of the choice is lost */
    }
    this.manual.clear(); // the places of the other direction mean nothing here
    this.update(this.text, this.modelKey);
  }

  /** The diagram as Mermaid text on the clipboard. */
  private async copyMermaid(): Promise<void> {
    if (!this.diagram?.nodes.length) return;
    const label = this.copyButton.textContent;
    try {
      await navigator.clipboard.writeText(toMermaid(this.diagram, this.direction));
      this.copyButton.textContent = "Copied";
    } catch {
      this.copyButton.textContent = "Copy failed";
    }
    setTimeout(() => (this.copyButton.textContent = label), 1500);
  }

  private setDetails(details: boolean): void {
    this.details = details;
    try {
      localStorage.setItem(DETAILS_KEY, details ? "1" : "0");
    } catch {
      /* only the memory of the choice is lost */
    }
    this.syncButtons();
    this.update(this.text, this.modelKey);
  }

  private setSplit(split: boolean): void {
    this.split = split;
    try {
      localStorage.setItem(SPLIT_KEY, split ? "1" : "0");
    } catch {
      /* only the memory of the choice is lost */
    }
    this.syncButtons();
    this.update(this.text, this.modelKey);
  }

  // -- the view --------------------------------------------------------------------------------
  private apply(view: View, free = true): void {
    this.view = view;
    if (free) this.fit = false;
    this.drawn?.world.setAttribute("transform", `translate(${view.tx} ${view.ty}) scale(${view.k})`);
    this.syncButtons();
  }

  private refit(): void {
    const { clientWidth: w, clientHeight: h } = this.stage;
    if (!this.layout || !w || !h) return;
    this.apply(fitView(w, h, this.layout.width, this.layout.height, this.layout.originX, this.layout.originY), false);
  }

  private setFit(): void {
    this.fit = true;
    this.refit();
    this.syncButtons();
  }

  private center(): { x: number; y: number } {
    return { x: this.stage.clientWidth / 2, y: this.stage.clientHeight / 2 };
  }

  private zoom(factor: number, at = this.center()): void {
    this.apply(zoomAt(this.view, factor, at.x, at.y));
  }

  private zoomTo(k: number): void {
    this.zoom(k / this.view.k);
  }

  private listen(): void {
    const stage = this.stage;
    const local = (e: { clientX: number; clientY: number }) => {
      const r = stage.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    stage.addEventListener(
      "wheel",
      (e) => (e.preventDefault(), this.zoom(wheelFactor(e.deltaY, e.deltaMode), local(e))),
      { passive: false },
    );
    // hovering a box or a line lights up its arrows: those that leave it strongly, those that enter it lightly
    const light = (e: PointerEvent) => {
      if (this.grab || !this.diagram) return highlightEdges(stage, new Set());
      const target = e.target as Element;
      const row = target.closest<SVGGElement>(".dg-row")?.dataset.id;
      const box = target.closest<SVGGElement>(".dg-node")?.dataset.id;
      const ends = new Set<string>();
      if (row) ends.add(row);
      else if (box) for (const [id, owner] of owners(this.diagram)) if (owner === box) ends.add(id);
      highlightEdges(stage, ends);
    };
    stage.addEventListener("pointerover", light);
    stage.addEventListener("pointerout", () => highlightEdges(stage, new Set()));
    stage.addEventListener("dblclick", (e) => !(e.target as Element).closest(".dg-node") && this.setFit());
    stage.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      const at = local(e);
      this.pointers.set(e.pointerId, at);
      this.dragged = false;
      // a drag that starts on a box moves that box; anywhere else it moves the whole drawing
      const id = (e.target as Element).closest<SVGGElement>(".dg-node")?.dataset.id;
      const placed = this.pointers.size === 1 ? this.layout?.nodes.find((p) => p.node.id === id) : undefined;
      this.grab = placed ? { id: placed.node.id, x: placed.x, y: placed.y, px: at.x, py: at.y } : null;
    });
    stage.addEventListener("pointermove", (e) => {
      const before = this.pointers.get(e.pointerId);
      if (!before) return;
      const now = local(e);
      if (this.pointers.size === 2) return this.pinch(e.pointerId, now);
      if (!this.dragged && Math.hypot(now.x - before.x, now.y - before.y) < DRAG_PX) return;
      if (!this.dragged) {
        this.dragged = true;
        stage.setPointerCapture(e.pointerId); // from here the drag is ours: the click that follows will not reach a box
        stage.classList.add("dragging");
      }
      this.pointers.set(e.pointerId, now);
      if (this.grab) {
        const g = this.grab;
        this.moveNode(g.id, g.x + (now.x - g.px) / this.view.k, g.y + (now.y - g.py) / this.view.k);
      } else this.apply(panBy(this.view, now.x - before.x, now.y - before.y));
    });
    const end = (e: PointerEvent) => {
      this.pointers.delete(e.pointerId);
      this.grab = null;
      stage.classList.remove("dragging");
      setTimeout(() => (this.dragged = false)); // after the click that ends a drag has been dealt with
    };
    stage.addEventListener("pointerup", end);
    stage.addEventListener("pointercancel", end);
    stage.addEventListener("keydown", (e) => {
      const box = (e.target as Element).closest<SVGGElement>(".dg-node");
      const step = (e.shiftKey ? 4 : 1) * NUDGE;
      const nudge: Record<string, [number, number]> = {
        ArrowLeft: [-step, 0],
        ArrowRight: [step, 0],
        ArrowUp: [0, -step],
        ArrowDown: [0, step],
      };
      if (e.altKey && box && nudge[e.key]) {
        // Alt+arrows move the box that has the focus
        const placed = this.layout?.nodes.find((p) => p.node.id === box.dataset.id);
        if (placed) this.moveNode(placed.node.id, placed.x + nudge[e.key][0], placed.y + nudge[e.key][1]);
        return e.preventDefault();
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const pan: Record<string, [number, number]> = {
        ArrowLeft: [PAN_STEP, 0],
        ArrowRight: [-PAN_STEP, 0],
        ArrowUp: [0, PAN_STEP],
        ArrowDown: [0, -PAN_STEP],
      };
      if (e.key === "+" || e.key === "=") this.zoom(STEP);
      else if (e.key === "-" || e.key === "_") this.zoom(1 / STEP);
      else if (e.key === "0") this.setFit();
      else if (e.shiftKey && pan[e.key]) this.apply(panBy(this.view, ...pan[e.key]));
      else return;
      e.preventDefault();
    });
  }

  /** Two fingers: the distance between them zooms, their middle moves the drawing. */
  private pinch(id: number, now: { x: number; y: number }): void {
    const [a, b] = [...this.pointers.entries()];
    const other = a[0] === id ? b[1] : a[1];
    const old = a[0] === id ? a[1] : b[1];
    const wasDistance = Math.hypot(old.x - other.x, old.y - other.y) || 1;
    const distance = Math.hypot(now.x - other.x, now.y - other.y);
    this.pointers.set(id, now);
    const mid = { x: (now.x + other.x) / 2, y: (now.y + other.y) / 2 };
    const wasMid = { x: (old.x + other.x) / 2, y: (old.y + other.y) / 2 };
    this.dragged = true;
    this.apply(panBy(zoomAt(this.view, distance / wasDistance, mid.x, mid.y), mid.x - wasMid.x, mid.y - wasMid.y));
  }

  private draw(): void {
    const layout = this.layout;
    if (!layout) {
      this.drawn = null;
      return this.stage.replaceChildren();
    }
    const drawn = drawDiagram(layout, (line) => !this.dragged && this.onJump(line));
    this.drawn = drawn;
    this.stage.replaceChildren(drawn.root);
    drawn.world.setAttribute("transform", `translate(${this.view.tx} ${this.view.ty}) scale(${this.view.k})`);
  }

  // -- moving a box --------------------------------------------------------------------------------
  /** Put a box at (x, y): its arrows follow, and the diagram remembers it until Reset. */
  private moveNode(id: string, x: number, y: number): void {
    const layout = this.layout;
    const placed = layout?.nodes.find((p) => p.node.id === id);
    if (!layout || !placed || !this.drawn) return;
    placed.x = x;
    placed.y = y;
    this.manual.set(id, { x, y });
    layout.manual.add(id);
    placeNode(this.drawn, id, x, y);
    measure(
      layout,
      layout.edges.map((e) => e.edge),
    );
    updateEdges(this.drawn, layout.edges);
    this.resetButton.hidden = false;
  }

  private resetLayout(): void {
    this.manual.clear();
    this.update(this.text, this.modelKey);
    if (this.fit) this.refit();
  }
}
