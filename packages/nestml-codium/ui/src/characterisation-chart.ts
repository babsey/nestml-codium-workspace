// Small line charts for the characterisation tab, as SVG: the arithmetic (extent, ticks) is pure and tested, the drawing
// uses createElementNS and textContent only (names, units and numbers come from the model and the server).

export interface Line {
  points: [number, number][];
  cls: string; // the style: colour and width come from the style sheet
  name?: string; // what the line is, for the CSV (the variable)
}

export interface ChartSpec {
  width: number;
  height: number;
  xLabel: string;
  yLabel: string;
  lines: Line[];
  hlines?: { y: number; label?: string; cls: string }[]; // a level, like the threshold
  vlines?: { x: number; cls: string }[]; // a moment, like the arrival of a spike
  bands?: { from: number; to: number; cls: string }[]; // a stretch of x, like the pulse
  ticks?: number[]; // x of marks along the top, like the output spikes
  marks?: number[]; // x of marks along the bottom, like the spikes that go in
  dots?: boolean; // a dot on each point (the f-I curve)
  xDomain?: [number, number];
  yDomain?: [number, number];
}

const NS = "http://www.w3.org/2000/svg";
/** What each drawn chart was made from: the export reads the numbers from here, not from the drawing. */
export const SPECS = new WeakMap<SVGSVGElement, ChartSpec>();
const MARGIN = { left: 52, right: 10, top: 8, bottom: 34 };

/** A value as short text: at most 4 significant digits, no trailing zeros, no exponent for ordinary sizes. */
export function formatTick(v: number): string {
  if (!Number.isFinite(v)) return "";
  if (v === 0) return "0";
  const abs = Math.abs(v);
  if (abs >= 1e5 || abs < 1e-3) return v.toExponential(1).replace(/\.0e/, "e");
  return String(Number(v.toPrecision(4)));
}

/** The range of some numbers, widened by *pad* (a share of it) so a line does not touch the frame; never empty. */
export function extent(values: readonly number[], pad = 0.06): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (!Number.isFinite(v)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (min === Infinity) return [0, 1];
  if (min === max) return [min - Math.max(Math.abs(min) * 0.05, 0.5), max + Math.max(Math.abs(max) * 0.05, 0.5)];
  const margin = (max - min) * pad;
  return [min - margin, max + margin];
}

/** Round-number ticks (1, 2, 5 times a power of ten) inside [min, max], about *count* of them. */
export function niceTicks(min: number, max: number, count = 5): number[] {
  if (!(max > min)) return [min];
  const raw = (max - min) / Math.max(1, count);
  const base = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * base).find((s) => s >= raw) ?? raw;
  const first = Math.ceil(min / step - 1e-9) * step;
  const out: number[] = [];
  for (let v = first; v <= max + step * 1e-9; v += step) out.push(Number(v.toPrecision(12)));
  return out;
}

export function el<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
  text?: string,
) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
}

/** The SVG of a chart. It scales to the width of its container (viewBox), so *width* and *height* are only proportions. */
export function drawChart(spec: ChartSpec): SVGSVGElement {
  const { width, height } = spec;
  const svg = el("svg", { viewBox: `0 0 ${width} ${height}`, class: "ch-chart", role: "img" });
  svg.setAttribute("aria-label", `${spec.yLabel} against ${spec.xLabel}`);
  const all = spec.lines.flatMap((l) => l.points);
  const [x0, x1] =
    spec.xDomain ??
    extent(
      all.map((p) => p[0]),
      0,
    );
  const [y0, y1] = spec.yDomain ?? extent([...all.map((p) => p[1]), ...(spec.hlines ?? []).map((h) => h.y)]);
  const plot = {
    x: MARGIN.left,
    y: MARGIN.top,
    w: width - MARGIN.left - MARGIN.right,
    h: height - MARGIN.top - MARGIN.bottom,
  };
  const sx = (v: number) => plot.x + ((v - x0) / (x1 - x0 || 1)) * plot.w;
  const sy = (v: number) => plot.y + plot.h - ((v - y0) / (y1 - y0 || 1)) * plot.h;
  const clipId = `ch-clip-${Math.random().toString(36).slice(2, 9)}`;
  const clip = el("clipPath", { id: clipId });
  clip.append(el("rect", { x: plot.x, y: plot.y, width: plot.w, height: plot.h }));
  svg.append(el("defs"), clip);

  for (const b of spec.bands ?? [])
    svg.append(
      el("rect", {
        class: `ch-band ${b.cls}`,
        x: sx(b.from),
        y: plot.y,
        width: Math.max(0, sx(b.to) - sx(b.from)),
        height: plot.h,
      }),
    );
  for (const v of niceTicks(y0, y1, 4)) {
    svg.append(el("line", { class: "ch-grid", x1: plot.x, x2: plot.x + plot.w, y1: sy(v), y2: sy(v) }));
    svg.append(el("text", { class: "ch-tick", x: plot.x - 5, y: sy(v) + 3.5, "text-anchor": "end" }, formatTick(v)));
  }
  for (const v of niceTicks(x0, x1, 6)) {
    svg.append(el("line", { class: "ch-grid", x1: sx(v), x2: sx(v), y1: plot.y, y2: plot.y + plot.h }));
    svg.append(
      el("text", { class: "ch-tick", x: sx(v), y: plot.y + plot.h + 14, "text-anchor": "middle" }, formatTick(v)),
    );
  }
  svg.append(el("rect", { class: "ch-frame", x: plot.x, y: plot.y, width: plot.w, height: plot.h }));
  const inside = el("g", { "clip-path": `url(#${clipId})` });
  for (const h of spec.hlines ?? [])
    inside.append(
      el("line", { class: `ch-level ${h.cls}`, x1: plot.x, x2: plot.x + plot.w, y1: sy(h.y), y2: sy(h.y) }),
    );
  for (const v of spec.vlines ?? [])
    inside.append(
      el("line", { class: `ch-moment ${v.cls}`, x1: sx(v.x), x2: sx(v.x), y1: plot.y, y2: plot.y + plot.h }),
    );
  const dots: SVGCircleElement[] = [];
  for (const line of spec.lines) {
    if (!line.points.length) continue;
    const d = line.points.map(([x, y], i) => `${i ? "L" : "M"}${sx(x).toFixed(1)} ${sy(y).toFixed(1)}`).join(" ");
    inside.append(el("path", { class: `ch-line ${line.cls}`, d }));
    if (spec.dots)
      // outside the clip: a dot on the edge of the plot (the first and the last point) is a whole dot
      for (const [x, y] of line.points)
        dots.push(el("circle", { class: `ch-dot ${line.cls}`, cx: sx(x), cy: sy(y), r: 3 }));
  }
  for (const t of spec.ticks ?? [])
    inside.append(el("line", { class: "ch-spike", x1: sx(t), x2: sx(t), y1: plot.y, y2: plot.y + 7 }));
  for (const m of spec.marks ?? [])
    inside.append(
      el("line", { class: "ch-input", x1: sx(m), x2: sx(m), y1: plot.y + plot.h - 7, y2: plot.y + plot.h }),
    );
  svg.append(inside, ...dots);
  for (const h of spec.hlines ?? []) {
    if (h.label)
      svg.append(
        el("text", { class: "ch-level-label", x: plot.x + plot.w - 3, y: sy(h.y) - 3, "text-anchor": "end" }, h.label),
      );
  }
  svg.append(
    el("text", { class: "ch-axis", x: plot.x + plot.w / 2, y: height - 4, "text-anchor": "middle" }, spec.xLabel),
  );
  const yl = el(
    "text",
    {
      class: "ch-axis",
      x: 11,
      y: plot.y + plot.h / 2,
      "text-anchor": "middle",
      transform: `rotate(-90 11 ${plot.y + plot.h / 2})`,
    },
    spec.yLabel,
  );
  svg.append(yl);
  SPECS.set(svg, spec);
  return svg;
}
