// The results of a characterisation as charts: the three figures of the NESTML model pages. Text goes in through
// textContent only (port, variable and unit names are model text).

import type { CharTrace, Characterisation } from "./api";
import { drawChart, formatTick } from "./characterisation-chart";
import { plotVariables, unitOf, withUnit } from "./characterisation-model";
import { el } from "./dom";

export const DEFAULT_WIDTH = 460; // px, when the panel has not been measured
const H = 120;

/** A chart is a little taller in a wide panel, so it keeps its proportions without getting flat. */
const tall = (base: number, width: number): number => Math.round(base * Math.min(1.8, Math.max(1, width / 600)));

function section(title: string, note?: string): HTMLElement {
  const s = el("section", "ch-section");
  s.append(el("h3", "", title));
  if (note) s.append(el("p", "ch-note", note));
  return s;
}

/** Charts of one run: the main variable on top (with the threshold and the spikes), the others that move below it. */
function traceCharts(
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

export function renderSynapticResponse(
  r: Characterisation,
  width = DEFAULT_WIDTH,
  selected: readonly string[] | null = null,
): HTMLElement {
  const s = section("Synaptic response", "One spike arrives on the port; the neuron's response to it.");
  if (!r.psp?.length) {
    s.append(el("p", "ch-empty", "The model has no spike input port."));
    return s;
  }
  for (const psp of r.psp) {
    s.append(el("h4", "", `${psp.port} · weight ${formatTick(psp.weight)}`));
    s.append(traceCharts(r, psp, { vlines: [{ x: psp.at, cls: "arrival" }] }, width, selected));
  }
  return s;
}

/** What a train is called in the note of its section. */
function trainName(run: { kind?: "poisson" | "regular" | "bursting"; seed: number }): string {
  if (run.kind === "regular") return "Regular train";
  if (run.kind === "bursting") return "Bursting train (bursts of 5 spikes)";
  return `Poisson train (seed ${run.seed})`;
}

/** The response to a spike train on each spike port: the spikes that go in, and the ones the neuron answers with. */
export function renderSpikeTrain(
  r: Characterisation,
  width = DEFAULT_WIDTH,
  selected: readonly string[] | null = null,
): HTMLElement {
  const s = section("Response to a spike train");
  if (!r.train?.length) {
    s.append(el("p", "ch-empty", "The model has no spike input port."));
    return s;
  }
  for (const run of r.train) {
    const seconds = (run.t.length ? run.t[run.t.length - 1] : 0) / 1000;
    const out = seconds > 0 ? run.spikes.length / seconds : 0;
    const kind = run.effect === "inhibitory" ? " · inhibitory" : "";
    s.append(el("h4", "", `${run.port}${kind} · ${formatTick(run.rate)} Hz · weight ${formatTick(run.weight)}`));
    s.append(
      el(
        "p",
        "ch-note",
        `${trainName(run)}: ${run.inputs.length} spikes in (marks at the bottom), ` +
          `${run.spikes.length} out (red marks), ${formatTick(out)} Hz.`,
      ),
    );
    s.append(traceCharts(r, run, { threshold: true, inputs: run.inputs }, width, selected));
  }
  return s;
}

/** The output rate against the input rate: a Poisson train of each rate on a spike port, with the weight of its train. */
export function renderRateSweep(r: Characterisation, width = DEFAULT_WIDTH, stopped = false): HTMLElement {
  const s = section("Output rate against input rate");
  if (!r.sweep?.length) {
    s.append(
      el(
        "p",
        "ch-empty",
        r.train?.length
          ? "The model has no excitatory spike port: the spikes of an inhibitory port cannot make the neuron fire."
          : "The model has no spike input port.",
      ),
    );
    return s;
  }
  for (const run of r.sweep) {
    const top = run.rates[run.rates.length - 1] ?? 1;
    const left = run.outputs.filter((x) => x === null).length;
    s.append(el("h4", "", `${run.port} · weight ${formatTick(run.weight)}`));
    s.append(
      el(
        "p",
        `ch-note${left > 0 && !stopped ? " ch-wait" : ""}`,
        `Poisson trains of ${run.rates.length} rates from 0 to ${formatTick(top)} Hz, each for ${formatTick(run.duration)} ms, ` +
          `all with this weight. ` +
          (left === 0
            ? ""
            : stopped
              ? `Stopped: ${run.rates.length - left} of ${run.rates.length} rates done.`
              : `Computing: ${run.rates.length - left} of ${run.rates.length} rates done…`),
      ),
    );
    const train = r.train?.find((t) => t.port === run.port);
    const box = el("div", "ch-charts");
    box.append(
      drawChart({
        width,
        height: tall(130, width),
        xLabel: "input rate (Hz)",
        yLabel: "output rate (Hz)",
        lines: [{ points: made(run.rates, run.outputs), cls: "main", name: "output rate" }],
        dots: true,
        vlines: train ? [{ x: train.rate, cls: "arrival" }] : [], // the rate of the spike train above
        xDomain: [run.rates[0] ?? 0, top],
        yDomain: [0, Math.max(1, ...known(run.outputs)) * 1.08],
      }),
    );
    s.append(box);
  }
  return s;
}

export function renderPulse(
  r: Characterisation,
  width = DEFAULT_WIDTH,
  selected: readonly string[] | null = null,
): HTMLElement {
  const s = section("Response to pulse current injection");
  const p = r.pulse;
  if (!p || !r.current) {
    s.append(el("p", "ch-empty", "The model has no current input, so a current cannot be injected."));
    return s;
  }
  const unit = r.current.unit;
  s.append(
    el(
      "p",
      "ch-note",
      `${formatTick(p.amplitude)} ${unit} from ${formatTick(p.start)} to ${formatTick(p.stop)} ms, into ${r.current.name}` +
        (r.current.via === "parameter" ? " (the parameter, as the model has no input port for a current)" : "."),
    ),
  );
  s.append(
    traceCharts(r, p, { bands: [{ from: p.start, to: p.stop, cls: "pulse" }], threshold: true }, width, selected),
  );
  const end = p.t.length ? p.t[p.t.length - 1] : p.stop;
  const steps: [number, number][] = [
    [0, 0],
    [p.start, 0],
    [p.start, p.amplitude],
    [p.stop, p.amplitude],
    [p.stop, 0],
    [end, 0],
  ];
  const current = el("div", "ch-charts");
  current.append(
    drawChart({
      width,
      height: tall(80, width),
      xLabel: "t (ms)",
      yLabel: withUnit(r.current.name, unit),
      lines: [{ points: steps, cls: "current", name: "current" }],
      xDomain: [0, end],
    }),
  );
  s.append(current);
  return s;
}

export function renderRamp(
  r: Characterisation,
  width = DEFAULT_WIDTH,
  selected: readonly string[] | null = null,
): HTMLElement {
  const s = section("Response to a current ramp");
  const p = r.ramp;
  if (!p || !r.current) {
    s.append(el("p", "ch-empty", "The model has no current input, so a current cannot be injected."));
    return s;
  }
  const unit = r.current.unit;
  s.append(
    el(
      "p",
      "ch-note",
      `The current rises in a straight line from 0 to ${formatTick(p.maximum)} ${unit} in ${formatTick(p.duration)} ms, into ${r.current.name}` +
        (p.first_spike_at === null
          ? ": the neuron did not fire."
          : `: the neuron fires its first spike at ${formatTick(p.first_spike_at)} ${unit}.`),
    ),
  );
  s.append(traceCharts(r, p, { threshold: true }, width, selected));
  const current = el("div", "ch-charts");
  current.append(
    drawChart({
      width,
      height: tall(80, width),
      xLabel: "t (ms)",
      yLabel: withUnit(r.current.name, unit),
      lines: [
        {
          points: [
            [0, 0],
            [p.duration, p.maximum],
          ],
          cls: "current",
          name: "current",
        },
      ],
      xDomain: [0, p.duration],
    }),
  );
  s.append(current);
  return s;
}

export function renderNoise(
  r: Characterisation,
  width = DEFAULT_WIDTH,
  selected: readonly string[] | null = null,
): HTMLElement {
  const s = section("Response to a noisy current");
  const p = r.noise;
  if (!p || !r.current) {
    s.append(el("p", "ch-empty", "The model has no current input, so a current cannot be injected."));
    return s;
  }
  const unit = r.current.unit;
  s.append(
    el(
      "p",
      "ch-note",
      `A current of ${formatTick(p.mean)} ${unit} with Gaussian noise of ${formatTick(p.std)} ${unit} (a new value every 2 ms, ` +
        `seed ${p.seed}), into ${r.current.name}: ${p.spikes.length} spikes, ${formatTick(p.rate)} Hz.`,
    ),
  );
  s.append(traceCharts(r, p, { threshold: true }, width, selected));
  return s;
}

/** The points of a curve that have been made: a rate that is null is not there yet. */
const made = (xs: number[], ys: (number | null)[]): [number, number][] =>
  xs.flatMap((x, i) => (ys[i] === null || ys[i] === undefined ? [] : [[x, ys[i] as number] as [number, number]]));
const known = (ys: (number | null)[]): number[] => ys.filter((y): y is number => y !== null);

export function renderFiCurve(r: Characterisation, width = DEFAULT_WIDTH, stopped = false): HTMLElement {
  const s = section("f-I curve");
  const fi = r.fi;
  if (!fi || !r.current) {
    s.append(el("p", "ch-empty", "The model has no current input, so there is no f-I curve."));
    return s;
  }
  s.append(
    el("p", "ch-note", `Spikes per second for a constant current, each held for ${formatTick(fi.duration)} ms.`),
  );
  const left = fi.rates.filter((x) => x === null).length;
  if (left > 0) {
    const done = `${fi.rates.length - left} of ${fi.rates.length} currents`;
    s.append(
      stopped ? el("p", "ch-note", `Stopped: ${done} done.`) : el("p", "ch-note ch-wait", `Computing: ${done} done…`),
    );
  }
  const box = el("div", "ch-charts");
  box.append(
    drawChart({
      width,
      height: tall(150, width),
      xLabel: withUnit("current", r.current.unit),
      yLabel: "rate (Hz)",
      lines: [{ points: made(fi.currents, fi.rates), cls: "main", name: "rate" }],
      dots: true,
      xDomain: [fi.currents[0] ?? 0, fi.currents[fi.currents.length - 1] ?? 1], // the whole axis from the start
      yDomain: [0, Math.max(1, ...known(fi.rates)) * 1.08],
    }),
  );
  s.append(box);
  const fine = fi.fine;
  if (fine && fine.currents.length) {
    const unit = r.current.unit;
    const first = fine.currents[0];
    const last = fine.currents[fine.currents.length - 1];
    s.append(
      el(
        "p",
        "ch-note",
        `Near the rheobase: ${fine.currents.length} currents, ${formatTick(fine.step)} ${unit} apart, from ${formatTick(first)} to ${formatTick(last)} ${unit} ` +
          `(the rheobase is ${formatTick(fine.onset ?? first)} ${unit}, where the neuron starts to fire).`,
      ),
    );
    const zoom = el("div", "ch-charts");
    zoom.append(
      drawChart({
        width,
        height: tall(130, width),
        xLabel: withUnit("current", unit),
        yLabel: "rate (Hz)",
        lines: [{ points: made(fine.currents, fine.rates), cls: "main", name: "rate" }],
        dots: true,
        vlines: fine.onset === null ? [] : [{ x: fine.onset, cls: "arrival" }],
        xDomain: [first, last], // the axis runs from the smallest to the largest current
        yDomain: [0, Math.max(1, ...known(fine.rates)) * 1.08],
      }),
    );
    s.append(zoom);
  } else if (fi.no_onset) {
    s.append(
      el(
        "p",
        "ch-note",
        "The neuron did not fire with any current that was tried: there are no fine steps near its onset.",
      ),
    );
  }
  return s;
}

/** A section whose part has not come yet. */
function waiting(title: string, stopped: boolean): HTMLElement {
  const s = section(title);
  s.append(el("p", "ch-note ch-wait", stopped ? "Not made: the run was stopped." : "Computing…"));
  return s;
}

/**
 * The whole result, drawn for a panel *width* pixels wide, or the reason there is none. While the parts are still coming,
 * *selected* is the choice of the variables to plot (null: the main one and those that change). *progress* says which have (`arrived`) and whether the run was `stopped`: a section that has not arrived is "Computing…",
 * the f-I curve is drawn with the points it has.
 */
export function renderResult(
  r: Characterisation,
  width = DEFAULT_WIDTH,
  progress: { arrived: ReadonlySet<string>; stopped: boolean } | null = null,
  selected: readonly string[] | null = null,
): HTMLElement[] {
  if (r.verdict !== "ok") {
    const box = el("div", "ch-problem");
    const why: Record<string, string> = {
      model_errors: "NESTML reports errors in the model, so it cannot be simulated.",
      cannot_simulate: "This model cannot be simulated with NESTML's Python target.",
      timeout: "The simulation took too long and was stopped.",
      internal: "The simulation failed.",
    };
    box.append(el("p", "", why[r.verdict] ?? "The simulation failed."));
    if (r.detail) box.append(el("p", "ch-detail", r.detail));
    for (const f of r.findings.filter((x) => x.severity === "error").slice(0, 5))
      box.append(el("p", "ch-detail", f.message));
    return [box];
  }
  // with no current input the pulse and the f-I curve never come: the notes (which come after the pulse) settle it
  const settled = progress?.arrived.has("notes") && !r.current;
  const wait = (part: string, settles = false): boolean =>
    progress !== null && !progress.arrived.has(part) && !(settles && settled);
  const stopped = progress?.stopped ?? false;
  const out = [
    wait("psp") ? waiting("Synaptic response", stopped) : renderSynapticResponse(r, width, selected),
    wait("train") ? waiting("Response to a spike train", stopped) : renderSpikeTrain(r, width, selected),
    wait("sweep_plan") ? waiting("Output rate against input rate", stopped) : renderRateSweep(r, width, stopped),
    wait("pulse", true) ? waiting("Response to pulse current injection", stopped) : renderPulse(r, width, selected),
    wait("ramp", true) ? waiting("Response to a current ramp", stopped) : renderRamp(r, width, selected),
    wait("noise", true) ? waiting("Response to a noisy current", stopped) : renderNoise(r, width, selected),
    wait("fi_plan", true) ? waiting("f-I curve", stopped) : renderFiCurve(r, width, stopped),
  ];
  for (const note of r.notes ?? []) out.push(el("p", "ch-note", note));
  return out;
}
