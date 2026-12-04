// The grid of the parameter screen as a smooth plane: the values between the grid points are interpolated (bilinear,
// the points at the middle of their cells), so there are no steps. It is drawn as small squares of one colour with a
// varying opacity, since an SVG file has to look the same outside the page (no canvas, no script).

import { el } from "./characterisation-chart";
import type { Heat } from "./characterisation-heat";

export const PIXEL = 4; // px: the side of a square of the plane
const FLOOR = 0.1; // the opacity of the least value (as the first shade of the cells)

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The value at a place of the grid (`gx`, `gy` in grid steps, the points at whole numbers), or null where there is none. */
export function interpolate(grid: (number | null | undefined)[][], gx: number, gy: number): number | null {
  const rows = grid.length;
  const cols = Math.max(...grid.map((r) => r.length), 0);
  const x = Math.min(cols - 1, Math.max(0, gx));
  const y = Math.min(rows - 1, Math.max(0, gy));
  const i0 = Math.floor(x);
  const j0 = Math.floor(y);
  const nearest = grid[Math.round(y)]?.[Math.round(x)];
  if (typeof nearest !== "number") return null; // the nearest point has no value: the square has none
  let sum = 0;
  let weight = 0;
  for (const [j, wy] of [
    [j0, 1 - (y - j0)],
    [j0 + 1, y - j0],
  ]) {
    for (const [i, wx] of [
      [i0, 1 - (x - i0)],
      [i0 + 1, x - i0],
    ]) {
      const v = grid[j]?.[i];
      if (typeof v !== "number" || wx * wy <= 0) continue; // a point without a value counts for nothing
      sum += v * wx * wy;
      weight += wx * wy;
    }
  }
  return weight > 0 ? sum / weight : nearest;
}

/** Draws the squares of the plane into `svg`; `cell` is the size of a cell of the grid, the least at the bottom left. */
export function drawField(
  svg: SVGSVGElement,
  h: Heat,
  plot: Box,
  cell: { w: number; h: number },
  low: number,
  high: number,
): void {
  const group = el("g", { class: "ch-plane" });
  const span = high - low;
  const rows = h.ys.length;
  for (let py = 0; py < plot.h; py += PIXEL) {
    const size = Math.min(PIXEL, plot.h - py);
    for (let px = 0; px < plot.w; px += PIXEL) {
      // the middle of the square, in grid steps (the second parameter goes up)
      const gx = (px + PIXEL / 2) / cell.w - 0.5;
      const gy = rows - 1 - ((py + size / 2) / cell.h - 0.5);
      const near = h.grid[Math.max(0, Math.min(rows - 1, Math.round(gy)))]?.[Math.max(0, Math.round(gx))];
      if (near === undefined) continue; // a point that a stopped screen did not reach: nothing is drawn there
      const v = interpolate(h.grid, gx, gy);
      const box = { x: plot.x + px, y: plot.y + py, width: Math.min(PIXEL, plot.w - px), height: size };
      if (v === null) {
        group.append(el("rect", { ...box, class: "ch-px none" }));
        continue;
      }
      const t = span > 0 ? (v - low) / span : 1;
      group.append(el("rect", { ...box, class: "ch-px", "fill-opacity": (FLOOR + (1 - FLOOR) * t).toFixed(3) }));
    }
  }
  svg.append(group);
}
