// The SVG of the diagram: a group of arrows and boxes inside a <g> that the view moves and scales. Each box is a group
// at its own place (transform), so moving one is setting one attribute. Every name and expression is model text: set with
// textContent only (SVG text nodes and <title>).

import type { DrawnEdge, Layout, Placed } from "./diagram-layout";

const NS = "http://www.w3.org/2000/svg";
const TITLE_CHARS = 26;
const DESC_CHARS = 36;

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
  groups: Map<string, { g: SVGGElement; rect: SVGRectElement }>; // the frames
  edges: { path: SVGPathElement; label: SVGTextElement | null }[]; // in the order of Layout.edges
}

export function drawDiagram(layout: Layout, activate: (line: number) => void): Drawn {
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
  const edges: Drawn["edges"] = layout.edges.map((e) => {
    const g = svg("g", { class: "dg-edge" });
    g.append(svg("title", {}, `${e.edge.from} → ${e.edge.to}${e.edge.label ? `: ${e.edge.label}` : ""}`));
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
  const groups = new Map<string, { g: SVGGElement; rect: SVGRectElement }>();
  const byId = new Map(layout.nodes.map((p) => [p.node.id, p]));
  const depth = (p: Placed): number => {
    let d = 0;
    for (let q = p; q.node.parent && byId.has(q.node.parent); q = byId.get(q.node.parent)!) d += 1;
    return d;
  };
  // frames first, the outer ones before the ones inside them, so that they are behind everything else
  const frames = layout.nodes.filter((p) => p.node.kind === "group").sort((a, b) => depth(a) - depth(b));
  for (const p of [...frames].reverse()) {
    const frame = group(p, activate);
    groups.set(p.node.id, frame);
    world.prepend(frame.g); // going backwards, so the outer frame ends up first
  }
  const nodes = new Map<string, SVGGElement>();
  for (const p of layout.nodes.filter((q) => q.node.kind !== "group")) {
    const g = node(p, activate);
    nodes.set(p.node.id, g);
    world.append(g);
  }
  root.append(defs, world);
  return { root, world, nodes, groups, edges };
}

function group(p: Placed, activate: (line: number) => void): { g: SVGGElement; rect: SVGRectElement } {
  const { node } = p;
  const g = svg("g", {
    class: `dg-group${node.title ? " titled" : ""}`,
    "data-id": node.id,
    transform: `translate(${p.x} ${p.y})`,
  });
  const rect = svg("rect", { x: 0, y: 0, width: p.w, height: p.h });
  g.append(rect);
  if (node.title) {
    const title = svg("text", { x: 14, y: 18, class: "dg-group-title" }, node.title);
    if (node.line !== null) {
      title.setAttribute("tabindex", "0");
      title.setAttribute("role", "button");
      title.setAttribute("aria-label", `${node.title} line ${node.line + 1}`);
      title.addEventListener("click", () => activate(node.line!));
      title.addEventListener(
        "keydown",
        (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), activate(node.line!)),
      );
    }
    g.append(title);
  }
  return { g, rect };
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
  g.append(svg("title", {}, [node.title, ...node.desc].join("\n")));
  g.append(svg("rect", { x: 0, y: 0, width: p.w, height: p.h, rx: 10 }));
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
  if (node.line !== null) {
    const go = () => activate(node.line!);
    g.addEventListener("click", go);
    g.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), go()));
  } else g.classList.add("static");
  return g;
}

export function placeNode(drawn: Drawn, id: string, x: number, y: number): void {
  drawn.nodes.get(id)?.setAttribute("transform", `translate(${x} ${y})`);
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

/** The frames at the places and sizes they have now (after a box inside them moved). */
export function placeGroups(drawn: Drawn, nodes: readonly Placed[]): void {
  for (const p of nodes) {
    const frame = drawn.groups.get(p.node.id);
    if (!frame) continue;
    frame.g.setAttribute("transform", `translate(${p.x} ${p.y})`);
    frame.rect.setAttribute("width", String(p.w));
    frame.rect.setAttribute("height", String(p.h));
  }
}
