// What the figures of the characterisation tab share: the width, the title of a section, the charts of one run.
// Text goes in through textContent only (port, variable and unit names are model text).

import type { CharTrace, Characterisation } from "./api";
import { drawChart } from "./characterisation-chart";
import { plotVariables, unitOf, withUnit } from "./characterisation-model";
import { el } from "./dom";

export const DEFAULT_WIDTH = 460; // px, when the panel has not been measured
const H = 120;

/** A chart is a little taller in a wide panel, so it keeps its proportions without getting flat. */
export const tall = (base: number, width: number): number => Math.round(base * Math.min(1.8, Math.max(1, width / 600)));

export function section(title: string, note?: string): HTMLElement {
  const s = el("section", "ch-section");
  s.append(el("h3", "", title));
  if (note) s.append(el("p", "ch-note", note));
  return s;
}

/** Charts of one run: the main variable on top (with the threshold and the spikes), the others that move below it. */
export function traceCharts(
  r: Characterisation,
  trace: CharTrace,
  extras: {
    vlines?: { x: number; cls: string }[];
    bands?: { from: number; to: number; cls: string }[];
    threshold?: boolean; // the spike threshold as a level on the main plot: for the run that makes the neuron fire
    inputs?: number[]; // the spikes that go in, as marks along the bottom of the main plot
  },
  width: number,
  selected: readonly string[] | null,
): HTMLElement {
  const box = el("div", "ch-charts");
  const total = trace.t.length ? trace.t[trace.t.length - 1] : 1;
  plotVariables(r, trace, selected).forEach((name, i) => {
    const main = i === 0 && name === r.primary;
    box.append(
      drawChart({
        width,
        height: tall(H, width),
        xLabel: "t (ms)",
        yLabel: withUnit(name, unitOf(r, name)),
        lines: [
          {
            points: trace.t.map((t, k) => [t, trace.series[name][k]] as [number, number]),
            cls: main ? "main" : "other",
            name,
          },
        ],
        hlines:
          main && extras.threshold && r.threshold != null ? [{ y: r.threshold, label: "V_th", cls: "threshold" }] : [],
        ticks: main ? trace.spikes : [],
        marks: main ? extras.inputs : [],
        xDomain: [0, total],
        vlines: extras.vlines,
        bands: extras.bands,
      }),
    );
  });
  return box;
}

/** The note of a figure that was stopped by its time budget (null: it was not): how far it got and what to do. */
export function limitNote(
  limit: { after_s: number; done: number; of: number } | undefined,
  what: string,
): HTMLElement | null {
  if (!limit) return null;
  return el(
    "p",
    "ch-note ch-limit",
    `Stopped after ${limit.after_s} s, the time limit of a figure: ${limit.done} of ${limit.of} ${what} are made. ` +
      'Run goes on from these points. Raise "Time limit of a figure" in the settings under Run, or make the figure smaller.',
  );
}
