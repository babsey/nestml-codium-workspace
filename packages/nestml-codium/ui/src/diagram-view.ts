// The Diagram tab: the workflow of the model as an SVG (boxes and arrows from diagram-layout.ts) on a stage that can be
// dragged and zoomed (diagram-viewport.ts): drag to move, wheel or pinch to zoom, + - 0 and Shift+arrows from the keyboard,
// "Fit" shows it whole. A click, or Enter, on a box goes to its line in the editor. Every name and expression is model text: set with textContent only (SVG text nodes, <title>).

import { Diagram, buildDiagram } from "./diagram-model";
import { Layout, Placed, layoutDiagram } from "./diagram-layout";
import { View, fitView, panBy, wheelFactor, zoomAt } from "./diagram-viewport";

const NS = "http://www.w3.org/2000/svg";
const TITLE_CHARS = 26;
const DESC_CHARS = 36;

function svg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
  text?: string,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (text !== undefined) el.textContent = text;
  return el;
}

/** *text* cut to *max* characters, with an ellipsis; the box's tooltip has the whole text. */
export const cut = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

const SPLIT_KEY = "nestml-codium-diagram-split";
const STEP = 1.25; // one press of + or -
const PAN_STEP = 48; // one press of an arrow key
const DRAG_PX = 4; // moved less than this: it was a click

function readSplit(): boolean {
  try {
    return localStorage.getItem(SPLIT_KEY) === "1";
  } catch {
    return false;
  }
}

export class DiagramView {
  private layout: Layout | null = null;
  private view: View = { k: 1, tx: 0, ty: 0 };
  private split = readSplit(); // one box per variable of the state and the parameters
  private text = "";
  private fit = true; // follows the panel's size and the drawing's, until the user pans or zooms
  private world: SVGGElement | null = null;
  private readonly stage: HTMLElement;
  private readonly note: HTMLElement;
  private readonly fitButton: HTMLButtonElement;
  private readonly splitButton: HTMLButtonElement;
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
      "One box for every variable of the state and of the parameters, instead of one box each",
      () => this.setSplit(!this.split),
    );
    bar.append(this.splitButton);
    const hint = document.createElement("span");
    hint.className = "dg-hint";
    hint.textContent = "Drag to move · scroll to zoom · click a box for its line";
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
  update(text: string): void {
    this.text = text;
    const diagram = buildDiagram(text, { split: this.split });
    this.layout = diagram.nodes.length ? layoutDiagram(diagram) : null;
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
  }

  private setSplit(split: boolean): void {
    this.split = split;
    try {
      localStorage.setItem(SPLIT_KEY, split ? "1" : "0");
    } catch {
      /* only the memory of the choice is lost */
    }
    this.syncButtons();
    this.update(this.text);
  }

  // -- the view --------------------------------------------------------------------------------
  private apply(view: View, free = true): void {
    this.view = view;
    if (free) this.fit = false;
    this.world?.setAttribute("transform", `translate(${view.tx} ${view.ty}) scale(${view.k})`);
    this.syncButtons();
  }

  private refit(): void {
    const { clientWidth: w, clientHeight: h } = this.stage;
    if (!this.layout || !w || !h) return;
    this.apply(fitView(w, h, this.layout.width, this.layout.height), false);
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
    stage.addEventListener("dblclick", (e) => !(e.target as Element).closest(".dg-node") && this.setFit());
    stage.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      this.pointers.set(e.pointerId, local(e));
      this.dragged = false;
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
      this.apply(panBy(this.view, now.x - before.x, now.y - before.y));
    });
    const end = (e: PointerEvent) => {
      this.pointers.delete(e.pointerId);
      stage.classList.remove("dragging");
      setTimeout(() => (this.dragged = false)); // after the click that ends a drag has been dealt with
    };
    stage.addEventListener("pointerup", end);
    stage.addEventListener("pointercancel", end);
    stage.addEventListener("keydown", (e) => {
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
      this.world = null;
      return this.stage.replaceChildren();
    }
    const root = svg("svg", {
      role: "group",
      "aria-label": "Workflow of the model: inputs, equations, update steps and output",
    });
    root.classList.add("dg");
    const marker = svg("marker", {
      id: "dg-head",
      orient: "auto",
      markerWidth: 8,
      markerHeight: 8,
      refX: 7,
      refY: 4,
      markerUnits: "userSpaceOnUse",
    });
    marker.append(svg("path", { d: "M0 0 L8 4 L0 8 Z", class: "dg-head" }));
    const defs = svg("defs");
    defs.append(marker);
    const world = svg("g", { class: "dg-world" });
    for (const e of layout.edges) {
      const g = svg("g", { class: "dg-edge" });
      g.append(svg("title", {}, `${e.edge.from} → ${e.edge.to}${e.edge.label ? `: ${e.edge.label}` : ""}`));
      g.append(svg("path", { d: e.d, "marker-end": "url(#dg-head)" }));
      if (e.edge.label)
        g.append(
          svg(
            "text",
            { x: e.label.x, y: e.label.y + 4, "text-anchor": "middle", class: "dg-label" },
            cut(e.edge.label, 28),
          ),
        );
      world.append(g);
    }
    for (const p of layout.nodes) world.append(this.node(p));
    root.append(defs, world);
    this.world = world;
    this.stage.replaceChildren(root);
    world.setAttribute("transform", `translate(${this.view.tx} ${this.view.ty}) scale(${this.view.k})`);
  }

  private node(p: Placed): SVGElement {
    const { node } = p;
    const g = svg("g", {
      class: `dg-node ${node.kind}`,
      tabindex: 0,
      role: "button",
      "aria-label": `${node.title}${node.line === null ? "" : `, line ${node.line + 1}`}`,
    });
    g.append(svg("title", {}, [node.title, ...node.desc].join("\n")));
    g.append(svg("rect", { x: p.x, y: p.y, width: p.w, height: p.h, rx: 10 }));
    g.append(
      svg(
        "text",
        { x: p.x + p.w / 2, y: p.y + 24, "text-anchor": "middle", class: "dg-title" },
        cut(node.title, TITLE_CHARS),
      ),
    );
    node.desc.forEach((line, i) =>
      g.append(
        svg(
          "text",
          { x: p.x + p.w / 2, y: p.y + 24 + 18 + i * 16, "text-anchor": "middle", class: "dg-desc" },
          cut(line, DESC_CHARS),
        ),
      ),
    );
    if (node.line !== null) {
      const go = () => !this.dragged && this.onJump(node.line!);
      g.addEventListener("click", go);
      g.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), go()));
    } else g.classList.add("static");
    return g;
  }
}

export type { Diagram };
