// The figures for a current that is injected: a pulse, a ramp and noise. Text goes in through textContent only.

import type { Characterisation } from "./api";
import { drawChart, formatTick } from "./characterisation-chart";
import { withUnit } from "./characterisation-model";
import { DEFAULT_WIDTH, section, tall, traceCharts } from "./characterisation-parts";
import { el } from "./dom";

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

/** What the noise is called in the note: Gaussian, or the Ornstein-Uhlenbeck process (a result with no kind is white). */
function noiseName(p: { kind?: "white" | "ou" }): string {
  return p.kind === "ou" ? "Ornstein-Uhlenbeck noise" : "Gaussian noise";
}

function noiseHow(p: { kind?: "white" | "ou"; tau?: number }): string {
  return p.kind === "ou" ? `correlation time ${formatTick(p.tau ?? 0)} ms` : "a new value every 2 ms";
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
      `A current of ${formatTick(p.mean)} ${unit} with ${noiseName(p)} of ${formatTick(p.std)} ${unit} ` +
        `(${noiseHow(p)}, seed ${p.seed}), into ${r.current.name}: ${p.spikes.length} spikes, ${formatTick(p.rate)} Hz.`,
    ),
  );
  s.append(traceCharts(r, p, { threshold: true }, width, selected));
  return s;
}
