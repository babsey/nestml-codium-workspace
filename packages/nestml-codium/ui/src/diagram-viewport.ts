// The arithmetic of panning and zooming the diagram: a view is a scale and an offset (screen = world * k + t).

export interface View {
  k: number;
  tx: number;
  ty: number;
}

export const MIN_K = 0.15;
export const MAX_K = 3;
const FIT_MARGIN = 16;
const FIT_MAX_K = 1.25; // a small diagram is not blown up to the whole panel

export const clampK = (k: number): number => Math.min(MAX_K, Math.max(MIN_K, k));

/** The view that shows a drawing of *lw* x *lh* whole, centred, in a stage of *w* x *h*. */
export function fitView(w: number, h: number, lw: number, lh: number): View {
  const k = clampK(Math.min(FIT_MAX_K, (w - 2 * FIT_MARGIN) / lw, (h - 2 * FIT_MARGIN) / lh));
  return { k, tx: (w - lw * k) / 2, ty: (h - lh * k) / 2 };
}

/** Zoom by *factor* keeping the world point under the screen point (cx, cy) where it is. */
export function zoomAt(v: View, factor: number, cx: number, cy: number): View {
  const k = clampK(v.k * factor);
  const ratio = k / v.k;
  return { k, tx: cx - (cx - v.tx) * ratio, ty: cy - (cy - v.ty) * ratio };
}

export const panBy = (v: View, dx: number, dy: number): View => ({ ...v, tx: v.tx + dx, ty: v.ty + dy });

/** The factor of one wheel event: smooth for a trackpad's small deltas, the same for a notched wheel's big ones. */
export const wheelFactor = (deltaY: number, deltaMode = 0): number =>
  Math.exp(-deltaY * (deltaMode === 1 ? 16 : 1) * 0.0015);
