// A grid of numbers as a heatmap, for the parameter screen with two parameters: a cell for each pair of values, shaded by
// the measure (a sequential scale of one hue, from weak to strong), the number written in the cell when it fits. Text goes
// in through textContent only (the names of the parameters come from the model).

import { SPECS, el, formatTick, type ChartSpec } from "./characterisation-chart";
import { drawField } from "./characterisation-plane";

export const LEVELS = 9; // the shades of the scale: `h-0` (the least) to `h-8` (the most)
const MARGIN = { left: 52, right: 10, top: 8, bottom: 34 };
const CELL_H = 26;
const MIN_LABEL_W = 34; // px: a cell narrower than this has no number in it (the number is in the CSV and the title)

export interface Heat {
  xs: number[]; // the values of the first parameter, along the bottom
  ys: number[]; // the values of the second, up the side
  grid: (number | null)[][]; // grid[j][i] for ys[j], xs[i]; a row may be shorter (a screen that was stopped)
  xLabel: string;
  yLabel: string;
  zLabel: string; // what the numbers are (the measure)
  base?: [number, number]; // the values of the model: that cell has a frame
  smooth?: boolean; // a plane with the values between the points interpolated, not a cell for each point
}

/** The shade (0 to LEVELS - 1) of a value between the least and the most. */
export function level(value: number, low: number, high: number): number {
  if (!(high > low)) return LEVELS - 1;
  return Math.min(LEVELS - 1, Math.max(0, Math.floor(((value - low) / (high - low)) * LEVELS)));
}

/** The cell of the grid that is nearest to a value: the one that holds the values of the model. */
export const nearest = (values: number[], x: number): number =>
  values.reduce((best, v, i) => (Math.abs(v - x) < Math.abs(values[best] - x) ? i : best), 0);

export function drawHeat(h: Heat, width: number): SVGSVGElement {
  const height = MARGIN.top + MARGIN.bottom + h.ys.length * CELL_H;
  const svg = el("svg", { viewBox: `0 0 ${width} ${height}`, class: "ch-chart ch-heat", role: "img" });
  svg.setAttribute("aria-label", `${h.zLabel} for ${h.yLabel} and ${h.xLabel}`);
  const plot = { x: MARGIN.left, y: MARGIN.top, w: width - MARGIN.left - MARGIN.right, h: h.ys.length * CELL_H };
  const cw = plot.w / Math.max(1, h.xs.length);
  const numbers = h.grid.flat().filter((v): v is number => v !== null && v !== undefined);
  const low = Math.min(...numbers);
  const high = Math.max(...numbers);
  if (h.smooth && numbers.length) drawField(svg, h, plot, { w: cw, h: CELL_H }, low, high);
  h.ys.forEach((y, j) => {
    // the second parameter goes up the side, from the least at the bottom
    const top = plot.y + plot.h - (j + 1) * CELL_H;
    h.xs.forEach((x, i) => {
      const v = h.grid[j]?.[i];
      const made = v !== undefined; // a cell that a stopped screen did not reach is not drawn
      if (!made) return;
      const box = { x: plot.x + i * cw, y: top, width: cw, height: CELL_H };
      const cls = h.smooth ? "ch-hit" : v === null ? "ch-cell none" : `ch-cell h-${level(v, low, high)}`;
      const rect = el("rect", { ...box, class: cls });
      rect.append(
        el(
          "title",
          {},
          `${h.yLabel} ${formatTick(y)}, ${h.xLabel} ${formatTick(x)}: ${v === null ? "none" : formatTick(v)}`,
        ),
      );
      svg.append(rect);
      if (cw >= MIN_LABEL_W && !h.smooth)
        svg.append(
          el(
            "text",
            {
              class: `ch-cell-label${v !== null && level(v, low, high) >= 6 ? " strong" : ""}`,
              x: box.x + cw / 2,
              y: top + CELL_H / 2 + 3.5,
              "text-anchor": "middle",
            },
            v === null ? "–" : formatTick(v),
          ),
        );
    });
    svg.append(
      el("text", { class: "ch-tick", x: plot.x - 5, y: top + CELL_H / 2 + 3.5, "text-anchor": "end" }, formatTick(y)),
    );
  });
  h.xs.forEach((x, i) => {
    if (h.xs.length > 12 && i % 2) return; // not so many labels that they run into each other
    svg.append(
      el(
        "text",
        { class: "ch-tick", x: plot.x + (i + 0.5) * cw, y: plot.y + plot.h + 14, "text-anchor": "middle" },
        formatTick(x),
      ),
    );
  });
  if (h.base) {
    const i = nearest(h.xs, h.base[0]);
    const j = nearest(h.ys, h.base[1]);
    svg.append(
      el("rect", {
        class: "ch-cell-base",
        x: plot.x + i * cw,
        y: plot.y + plot.h - (j + 1) * CELL_H,
        width: cw,
        height: CELL_H,
      }),
    );
  }
  svg.append(
    el("text", { class: "ch-axis", x: plot.x + plot.w / 2, y: height - 4, "text-anchor": "middle" }, h.xLabel),
  );
  const mid = plot.y + plot.h / 2;
  svg.append(
    el(
      "text",
      { class: "ch-axis", x: 11, y: mid, "text-anchor": "middle", transform: `rotate(-90 11 ${mid})` },
      h.yLabel,
    ),
  );
  // the numbers for the CSV: a series for each value of the second parameter
  const spec: ChartSpec = {
    width,
    height,
    xLabel: h.xLabel,
    yLabel: h.zLabel,
    lines: h.ys.map((y, j) => ({
      points: h.xs.flatMap((x, i) =>
        typeof h.grid[j]?.[i] === "number" ? [[x, h.grid[j][i] as number] as [number, number]] : [],
      ),
      cls: "main",
      name: `${h.yLabel} = ${formatTick(y)}`,
    })),
  };
  SPECS.set(svg, spec);
  return svg;
}
