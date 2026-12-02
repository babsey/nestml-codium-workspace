import { describe, expect, it } from "vitest";
import { MAX_K, MIN_K, clampK, fitView, panBy, wheelFactor, zoomAt } from "../src/diagram-viewport";

const screen = (v: { k: number; tx: number; ty: number }, x: number, y: number) => ({
  x: x * v.k + v.tx,
  y: y * v.k + v.ty,
});

describe("fitView", () => {
  it("centres a drawing that fits, at most a bit bigger than it is", () => {
    const v = fitView(1000, 800, 400, 200);
    expect(v.k).toBeCloseTo(1.25);
    expect(screen(v, 0, 0).x + screen(v, 400, 0).x).toBeCloseTo(1000); // equal space left and right
    expect(screen(v, 0, 0).y + screen(v, 0, 200).y).toBeCloseTo(800);
  });
  it("shrinks a big drawing to the width or the height, whichever is tighter", () => {
    expect(fitView(500, 1000, 2000, 400).k).toBeCloseTo((500 - 32) / 2000);
    expect(fitView(1000, 300, 800, 800).k).toBeCloseTo((300 - 32) / 800);
  });
  it("never goes below the smallest scale", () => expect(fitView(100, 100, 1e6, 1e6).k).toBe(MIN_K));
});

describe("zoomAt", () => {
  it("keeps the point under the cursor where it is", () => {
    const v = { k: 0.8, tx: 30, ty: -12 };
    const world = { x: (200 - v.tx) / v.k, y: (150 - v.ty) / v.k };
    const z = zoomAt(v, 1.6, 200, 150);
    expect(z.k).toBeCloseTo(1.28);
    const back = screen(z, world.x, world.y);
    expect(back.x).toBeCloseTo(200);
    expect(back.y).toBeCloseTo(150);
  });
  it("stops at the limits and then does not move", () => {
    const top = zoomAt({ k: MAX_K, tx: 5, ty: 6 }, 2, 100, 100);
    expect(top).toEqual({ k: MAX_K, tx: 5, ty: 6 });
    expect(zoomAt({ k: 1, tx: 0, ty: 0 }, 1e-9, 0, 0).k).toBe(MIN_K);
    expect(clampK(99)).toBe(MAX_K);
  });
});

describe("panBy and wheelFactor", () => {
  it("moves the offset only", () => expect(panBy({ k: 2, tx: 1, ty: 2 }, 10, -4)).toEqual({ k: 2, tx: 11, ty: -2 }));
  it("scrolling up zooms in, down zooms out, by the same amount each way", () => {
    expect(wheelFactor(-100)).toBeGreaterThan(1);
    expect(wheelFactor(100)).toBeLessThan(1);
    expect(wheelFactor(-100) * wheelFactor(100)).toBeCloseTo(1);
    expect(wheelFactor(-3, 1)).toBeCloseTo(wheelFactor(-48, 0)); // lines instead of pixels
  });
});
