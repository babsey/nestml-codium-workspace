// The SVG of the diagram: a group of arrows and boxes inside a <g> that the view moves and scales. Each box is a group
// at its own place (transform), so moving one is setting one attribute. A block (the update block, a handler) is one box
// with a row for each line of it. Every name and expression is model text: set with textContent only (SVG text nodes and
// <title>).

import { BLOCK_W, CODE_MAX_CHARS, CODE_PAD, INDENT, ROW_H, rowsTop } from "./diagram-geometry";
import type { DrawnEdge, Layout, Placed } from "./diagram-layout";
import type { DNode, DRow } from "./diagram-model";

const NS = "http://www.w3.org/2000/svg";
const TITLE_CHARS = 26;
const DESC_CHARS = 36;
const ROW_CHARS = 44; // what fits in a row of a block, before its indent (12 px monospace is about 7.2 px a character)

export function svg<K extends keyof SVGElementTagNameMap>(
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

export interface Drawn {
  root: SVGSVGElement;
  world: SVGGElement;
  nodes: Map<string, SVGGElement>;
  edges: { path: SVGPathElement; label: SVGTextElement | null }[]; // in the order of Layout.edges
}

export function drawDiagram(layout: Layout, activate: (line: number) => void): Drawn {
  const root = svg("svg", {
    role: "group",
    "aria-label": "Workflow of the model: inputs, equations, update block and output",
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
  const hot = svg("marker", {
    id: "dg-head-hot",
    orient: "auto",
    markerWidth: 8,
    markerHeight: 8,
    refX: 7,
    refY: 4,
    markerUnits: "userSpaceOnUse",
  });
  hot.append(svg("path", { d: "M0 0 L8 4 L0 8 Z", class: "dg-head hot" }));
  const defs = svg("defs");
  defs.append(marker, hot);
  const world = svg("g", { class: "dg-world" });
  const edges: Drawn["edges"] = layout.edges.map((e) => {
    const g = svg("g", { class: "dg-edge", "data-from": e.edge.from, "data-to": e.edge.to });
    const path = svg("path", { d: e.d, "marker-end": "url(#dg-head)" });
    g.append(path);
    let label: SVGTextElement | null = null;
    if (e.edge.label) {
      label = svg(
        "text",
        { x: e.label.x, y: e.label.y + 4, "text-anchor": "middle", class: "dg-label" },
        cut(e.edge.label, 28),
      );
      g.append(label);
    }
    world.append(g);
    return { path, label };
  });
  const nodes = new Map<string, SVGGElement>();
  for (const p of layout.nodes) {
    const g = p.node.rows ? block(p, activate) : node(p, activate);
    nodes.set(p.node.id, g);
    world.append(g);
  }
  root.append(defs, world);
  return { root, world, nodes, edges };
}

/** A click or Enter on *el* goes to *line* (the click stops here: a row is in a box that has a click of its own). */
function activateOn(el: SVGElement, line: number | null, activate: (line: number) => void): void {
  if (line === null) return;
  const go = (e: Event) => (e.stopPropagation(), activate(line));
  el.addEventListener("click", go);
  el.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), go(e)));
}

function node(p: Placed, activate: (line: number) => void): SVGGElement {
  const { node } = p;
  const g = svg("g", {
    class: `dg-node ${node.kind}`,
    "data-id": node.id,
    transform: `translate(${p.x} ${p.y})`,
    tabindex: 0,
    role: "button",
    "aria-label": `${node.title}${node.line === null ? "" : `, line ${node.line + 1}`}`,
  });
  g.append(svg("rect", { x: 0, y: 0, width: p.w, height: p.h, rx: 10 }));
  if (node.code !== undefined) {
    g.append(svg("text", { x: CODE_PAD, y: p.h / 2 + 4, class: "dg-code" }, cut(node.code, CODE_MAX_CHARS)));
    if (node.line !== null) activateOn(g, node.line, activate);
    else g.classList.add("static");
    return g;
  }
  g.append(
    svg("text", { x: p.w / 2, y: 24, "text-anchor": "middle", class: "dg-title" }, cut(node.title, TITLE_CHARS)),
  );
  node.desc.forEach((line, i) =>
    g.append(
      svg(
        "text",
        { x: p.w / 2, y: 24 + 18 + i * 16, "text-anchor": "middle", class: "dg-desc" },
        cut(line, DESC_CHARS),
      ),
    ),
  );
  if (node.line !== null) activateOn(g, node.line, activate);
  else g.classList.add("static");
  return g;
}

/** The colour of a block: the equations green, the state mint, the parameters yellow, the update block orange, a handler (onCondition, onReceive) cyan. */
const blockClass = (id: string): string =>
  id === "blk:equations"
    ? "equations"
    : id === "blk:input"
      ? "input-block"
      : id === "blk:output"
        ? "output-block"
        : id === "blk:state"
          ? "state-block"
          : id === "blk:params"
            ? "params-block"
            : id.startsWith("blk:rx")
              ? "handler"
              : "update";

/** A block: one box, a title bar, and a row for each line of the block, moved in by its nesting. */
function block(p: Placed, activate: (line: number) => void): SVGGElement {
  const { node } = p;
  const g = svg("g", {
    class: `dg-node block ${blockClass(node.id)}`,
    "data-id": node.id,
    transform: `translate(${p.x} ${p.y})`,
  });
  g.append(svg("rect", { class: "dg-block-frame", x: 0, y: 0, width: BLOCK_W, height: p.h, rx: 10 }));
  if (node.title) {
    const title = svg("text", { x: 14, y: 19, class: "dg-block-title" }, node.title);
    g.append(title);
    if (node.line !== null) {
      title.setAttribute("tabindex", "0");
      title.setAttribute("role", "button");
      title.setAttribute("aria-label", `${node.title} line ${node.line + 1}`);
      activateOn(title, node.line, activate);
    }
  }
  (node.rows ?? []).forEach((row, k) => g.append(rowElement(node, row, k, activate)));
  return g;
}

function rowElement(node: DNode, row: DRow, k: number, activate: (line: number) => void): SVGGElement {
  const top = rowsTop(node) + k * ROW_H;
  const g = svg("g", {
    class: `dg-row ${row.kind}`,
    "data-id": row.id,
    transform: `translate(0 ${top})`,
    tabindex: row.line === null ? -1 : 0,
    role: "button",
    "aria-label": `${row.text}${row.line === null ? "" : `, line ${row.line + 1}`}`,
  });
  g.append(svg("rect", { x: 4, y: 1, width: BLOCK_W - 8, height: ROW_H - 2, rx: 5 }));
  const x = 14 + row.depth * INDENT;
  g.append(
    svg("text", { x, y: ROW_H / 2 + 4, class: "dg-row-text" }, cut(row.text, Math.floor(ROW_CHARS - row.depth * 2.3))),
  );
  activateOn(g, row.line, activate);
  return g;
}

export function placeNode(drawn: Drawn, id: string, x: number, y: number): void {
  drawn.nodes.get(id)?.setAttribute("transform", `translate(${x} ${y})`);
}

/**
 * Light up the arrows of what is under the pointer: the ones that leave it (`out`) and the ones that enter it (`in`).
 * *ends* is the ids that count as "it": a row, or every row of a box and the box. Nothing in *ends* clears it.
 */
export function highlightEdges(root: Element, ends: ReadonlySet<string>): void {
  for (const g of root.querySelectorAll<SVGGElement>(".dg-edge")) {
    const out = ends.has(g.dataset.from ?? "");
    const into = ends.has(g.dataset.to ?? "");
    g.classList.toggle("out", out);
    g.classList.toggle("in", into && !out);
    g.querySelector("path")?.setAttribute("marker-end", out || into ? "url(#dg-head-hot)" : "url(#dg-head)");
  }
}

/** Point the drawn arrows at new paths (the same arrows, in the same order). */
export function updateEdges(drawn: Drawn, edges: readonly DrawnEdge[]): void {
  edges.forEach((e, i) => {
    const el = drawn.edges[i];
    if (!el) return;
    el.path.setAttribute("d", e.d);
    el.label?.setAttribute("x", String(e.label.x));
    el.label?.setAttribute("y", String(e.label.y + 4));
  });
}
