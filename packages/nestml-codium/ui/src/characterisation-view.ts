// The results of a characterisation as charts: the three figures of the NESTML model pages. Text goes in through
// textContent only (port, variable and unit names are model text).

import type { CharTrace, Characterisation } from "./api";
import { drawChart, formatTick } from "./characterisation-chart";
import { plotVariables, unitOf, withUnit } from "./characterisation-model";
import { el } from "./dom";

const W = 460;
const H = 120;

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
  },
): HTMLElement {
  const box = el("div", "ch-charts");
  const total = trace.t.length ? trace.t[trace.t.length - 1] : 1;
  plotVariables(r, trace).forEach((name, i) => {
    const main = i === 0 && name === r.primary;
    box.append(
      drawChart({
        width: W,
        height: H,
        xLabel: "t (ms)",
        yLabel: withUnit(name, unitOf(r, name)),
        lines: [
          {
            points: trace.t.map((t, k) => [t, trace.series[name][k]] as [number, number]),
            cls: main ? "main" : "other",
          },
        ],
        hlines:
          main && extras.threshold && r.threshold != null ? [{ y: r.threshold, label: "V_th", cls: "threshold" }] : [],
        ticks: main ? trace.spikes : [],
        xDomain: [0, total],
        vlines: extras.vlines,
        bands: extras.bands,
      }),
    );
  });
  return box;
}

export function renderSynapticResponse(r: Characterisation): HTMLElement {
  const s = section("Synaptic response", "One spike arrives on the port; the neuron's response to it.");
  if (!r.psp?.length) {
    s.append(el("p", "ch-empty", "The model has no spike input port."));
    return s;
  }
  for (const psp of r.psp) {
    s.append(el("h4", "", `${psp.port} · weight ${formatTick(psp.weight)}`));
    s.append(traceCharts(r, psp, { vlines: [{ x: psp.at, cls: "arrival" }] }));
  }
  return s;
}

export function renderPulse(r: Characterisation): HTMLElement {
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
  s.append(traceCharts(r, p, { bands: [{ from: p.start, to: p.stop, cls: "pulse" }], threshold: true }));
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
      width: W,
      height: 80,
      xLabel: "t (ms)",
      yLabel: withUnit(r.current.name, unit),
      lines: [{ points: steps, cls: "current" }],
      xDomain: [0, end],
    }),
  );
  s.append(current);
  return s;
}

export function renderFiCurve(r: Characterisation): HTMLElement {
  const s = section("f-I curve");
  const fi = r.fi;
  if (!fi || !r.current) {
    s.append(el("p", "ch-empty", "The model has no current input, so there is no f-I curve."));
    return s;
  }
  s.append(
    el("p", "ch-note", `Spikes per second for a constant current, each held for ${formatTick(fi.duration)} ms.`),
  );
  const box = el("div", "ch-charts");
  box.append(
    drawChart({
      width: W,
      height: 150,
      xLabel: withUnit("current", r.current.unit),
      yLabel: "rate (Hz)",
      lines: [{ points: fi.currents.map((c, i) => [c, fi.rates[i]] as [number, number]), cls: "main" }],
      dots: true,
      yDomain: [0, Math.max(1, ...fi.rates) * 1.08],
    }),
  );
  s.append(box);
  return s;
}

/** The whole result, or the reason there is none. */
export function renderResult(r: Characterisation): HTMLElement[] {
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
  const out = [renderSynapticResponse(r), renderPulse(r), renderFiCurve(r)];
  for (const note of r.notes ?? []) out.push(el("p", "ch-note", note));
  return out;
}
