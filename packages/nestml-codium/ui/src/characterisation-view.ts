// The results of a characterisation as charts: the spike train, the sweep, the f-I curve and the whole result (the
// figures of the NESTML model pages and the ones for an injected current are in `characterisation-currents.ts`). Text goes in through
// textContent only (port, variable and unit names are model text).

import type { Characterisation } from "./api";
import { drawChart, formatTick } from "./characterisation-chart";
import { withUnit } from "./characterisation-model";
import { renderNoise, renderPulse, renderRamp } from "./characterisation-currents";
import { DEFAULT_WIDTH, limitNote, section, tall, traceCharts } from "./characterisation-parts";
import { MIX_TITLE, renderMix } from "./characterisation-mix";
import { renderScreen } from "./characterisation-screen";
import { el } from "./dom";

export { DEFAULT_WIDTH, renderNoise, renderPulse, renderRamp };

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
function trainName(run: {
  kind?: "poisson" | "regular" | "bursting";
  burst?: { spikes: number; gap: number };
  seed: number;
}): string {
  if (run.kind === "regular") return "Regular train";
  if (run.kind === "bursting") {
    const b = run.burst ?? { spikes: 5, gap: 5 }; // a result made before the burst was a setting
    return `Bursting train (bursts of ${b.spikes} spikes, ${formatTick(b.gap)} ms apart)`;
  }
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

/** The section, with the note that its figure was stopped by its time budget when it was. */
function limited(s: HTMLElement, limit: { after_s: number; done: number; of: number } | undefined, what: string) {
  const note = limitNote(limit, what);
  if (note) s.append(note);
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
    wait("mix") ? waiting(MIX_TITLE, stopped) : renderMix(r, width, selected),
    wait("sweep_plan")
      ? waiting("Output rate against input rate", stopped)
      : limited(renderRateSweep(r, width, stopped || !!r.limits?.sweep), r.limits?.sweep, "input rates"),
    wait("pulse", true) ? waiting("Response to pulse current injection", stopped) : renderPulse(r, width, selected),
    wait("ramp", true) ? waiting("Response to a current ramp", stopped) : renderRamp(r, width, selected),
    wait("noise", true) ? waiting("Response to a noisy current", stopped) : renderNoise(r, width, selected),
    wait("fi_plan", true)
      ? waiting("f-I curve", stopped)
      : limited(renderFiCurve(r, width, stopped || !!r.limits?.fi), r.limits?.fi, "currents"),
    wait("screen")
      ? waiting("Parameter screen", stopped)
      : limited(renderScreen(r, width), r.screen?.incomplete, "values"),
  ];
  for (const note of r.notes ?? []) out.push(el("p", "ch-note", note));
  return out;
}
