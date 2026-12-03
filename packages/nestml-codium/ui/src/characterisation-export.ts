// Export of a chart of the characterisation tab: as an SVG file that looks as it does on the screen (the style sheet
// is copied into the elements, since a file has none) and as CSV with the numbers it was drawn from.
import { SPECS } from "./characterisation-chart";
import type { ChartSpec } from "./characterisation-chart";

const STYLE_PROPS = [
  "fill",
  "fill-opacity",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-dasharray",
  "stroke-linejoin",
  "opacity",
  "font-size",
  "font-family",
];

/** A field of a CSV line: quoted when it holds a comma, a quote or a line break. */
function field(v: string | number): string {
  const text = String(v);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** The numbers of a chart as CSV: a line `series,x,y` for each point; marks along an axis (spikes) have no y. */
export function chartCsv(spec: ChartSpec): string {
  const rows: (string | number)[][] = [["series", spec.xLabel, spec.yLabel]];
  spec.lines.forEach((line) => {
    for (const [x, y] of line.points) rows.push([line.name ?? line.cls, x, y]);
  });
  for (const x of spec.ticks ?? []) rows.push(["output spikes", x, ""]);
  for (const x of spec.marks ?? []) rows.push(["input spikes", x, ""]);
  return rows.map((r) => r.map(field).join(",")).join("\n") + "\n";
}

/** The SVG of a drawn chart as a standalone file: with its style and a background, in the colours of the theme. */
export function chartSvg(svg: SVGSVGElement): string {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  const live = [svg, ...svg.querySelectorAll("*")];
  const clones = [copy, ...copy.querySelectorAll("*")];
  live.forEach((node, i) => {
    const computed = getComputedStyle(node);
    const style = STYLE_PROPS.map((p) => `${p}:${computed.getPropertyValue(p)}`).join(";");
    clones[i].setAttribute("style", style);
  });
  const [, , w, h] = (svg.getAttribute("viewBox") ?? "0 0 400 200").split(" ").map(Number);
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  copy.setAttribute("width", String(w));
  copy.setAttribute("height", String(h));
  const background = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  background.setAttribute("width", "100%");
  background.setAttribute("height", "100%");
  background.setAttribute("fill", getComputedStyle(document.documentElement).getPropertyValue("--bg").trim() || "#fff");
  copy.insertBefore(background, copy.firstChild);
  return new XMLSerializer().serializeToString(copy);
}

function download(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function button(label: string, title: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "ch-export-btn";
  b.textContent = label;
  b.title = title;
  b.addEventListener("click", onClick);
  return b;
}

/**
 * Put every chart of *body* in a box with two buttons, SVG and CSV (shown when the chart is hovered or has focus).
 * *part* names the files: `<part>-<n>.svg`.
 */
export function addExports(body: HTMLElement, part: string): void {
  body.querySelectorAll<SVGSVGElement>("svg.ch-chart").forEach((svg, i) => {
    if (svg.parentElement?.classList.contains("ch-chart-wrap")) return;
    const name = `characterisation-${part}-${i + 1}`;
    const wrap = document.createElement("div");
    wrap.className = "ch-chart-wrap";
    const bar = document.createElement("div");
    bar.className = "ch-export";
    bar.append(
      button("SVG", "Save this chart as an SVG file", () =>
        download(`${name}.svg`, chartSvg(svg), "image/svg+xml;charset=utf-8"),
      ),
      button("CSV", "Save the numbers of this chart as a CSV file", () => {
        const spec = SPECS.get(svg);
        if (spec) download(`${name}.csv`, chartCsv(spec), "text/csv;charset=utf-8");
      }),
    );
    svg.replaceWith(wrap);
    wrap.append(svg, bar);
  });
}
