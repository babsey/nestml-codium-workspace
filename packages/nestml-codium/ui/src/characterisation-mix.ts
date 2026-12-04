// The mix of trains: a Poisson train on every spike port at once, excitatory and inhibitory. Text goes in through
// textContent only (port names come from the model).

import type { Characterisation } from "./api";
import { mixRun } from "./characterisation-model";
import { formatTick } from "./characterisation-chart";
import { DEFAULT_WIDTH, section, traceCharts } from "./characterisation-parts";
import { el } from "./dom";

export const MIX_TITLE = "Excitatory and inhibitory trains together";

export function renderMix(
  r: Characterisation,
  width = DEFAULT_WIDTH,
  selected: readonly string[] | null = null,
): HTMLElement {
  const s = section(MIX_TITLE);
  const m = mixRun(r);
  if (!m) {
    s.append(el("p", "ch-empty", r.mix && "message" in r.mix ? r.mix.message : "The model has no spike input port."));
    return s;
  }
  const ports = m.ports
    .map(
      (p) =>
        `${p.port}${p.effect === "inhibitory" ? " (inhibitory)" : ""}: ${formatTick(p.rate)} Hz, ` +
        `weight ${formatTick(p.weight)}, ${p.inputs.length} spikes`,
    )
    .join("; ");
  s.append(
    el(
      "p",
      "ch-note",
      `Poisson trains on every port at once for ${formatTick(m.duration)} ms (seed ${m.seed}): ${ports}. ` +
        `The neuron fired ${m.spikes.length} times (red marks), ${formatTick(m.rate)} Hz; the marks at the bottom are the ` +
        `spikes that go in, all ports together.`,
    ),
  );
  const inputs = m.ports.flatMap((p) => p.inputs).sort((a, b) => a - b);
  s.append(traceCharts(r, m, { threshold: true, inputs }, width, selected));
  return s;
}
