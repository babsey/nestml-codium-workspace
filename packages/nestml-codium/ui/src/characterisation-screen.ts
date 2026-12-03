// The parameter screen: one measure of the model against the value of one of its parameters. Text goes in through
// textContent only (the name of a parameter and its unit are model text).

import type { Characterisation } from "./api";
import { drawChart, formatTick } from "./characterisation-chart";
import { unitOf, withUnit } from "./characterisation-model";
import { DEFAULT_WIDTH, section, tall } from "./characterisation-parts";
import { el } from "./dom";

/** What each measure is called, as a sentence and as the label of the axis. */
function measureName(r: Characterisation, s: NonNullable<Characterisation["screen"]>): { text: string; axis: string } {
  if (s.measure === "psp") {
    const unit = unitOf(r, r.primary ?? "");
    return {
      text: `the peak of the response of ${r.primary ?? "the membrane"} to one spike on ${s.port ?? "the port"} (weight ${formatTick(s.weight ?? 0)})`,
      axis: withUnit("PSP peak", unit),
    };
  }
  if (s.measure === "onset") {
    return {
      text: "the current at which the neuron starts to fire (found by runs for each value)",
      axis: withUnit("onset current", r.current?.unit ?? ""),
    };
  }
  return {
    text: `the output rate for a constant current of ${formatTick(s.current ?? 0)} ${r.current?.unit ?? ""}`.trim(),
    axis: "rate (Hz)",
  };
}

export function renderScreen(r: Characterisation, width = DEFAULT_WIDTH): HTMLElement {
  const sec = section("Parameter screen");
  const s = r.screen;
  if (!s || !s.values.length) {
    sec.append(el("p", "ch-empty", s?.message || "The parameter screen has not been made."));
    return sec;
  }
  const name = measureName(r, s);
  const unit = s.unit ?? "";
  sec.append(
    el(
      "p",
      "ch-note",
      `${s.param} from ${formatTick(s.values[0])} to ${formatTick(s.values[s.values.length - 1])}${unit ? " " + unit : ""} ` +
        `(${s.values.length} values, the model has ${formatTick(s.baseline ?? 0)}), each ${formatTick(s.duration ?? 0)} ms: ` +
        `${name.text}.`,
    ),
  );
  const points = s.values.flatMap((x, i) =>
    s.results[i] == null ? [] : [[x, s.results[i] as number] as [number, number]],
  );
  const missing = s.values.length - points.length;
  if (missing > 0) {
    sec.append(
      el(
        "p",
        "ch-note",
        `${missing} of the values have no ${s.measure === "onset" ? "onset (the neuron did not fire)" : "result"}.`,
      ),
    );
  }
  const box = el("div", "ch-charts");
  box.append(
    drawChart({
      width,
      height: tall(150, width),
      xLabel: withUnit(s.param ?? "parameter", unit),
      yLabel: name.axis,
      lines: [{ points, cls: "main", name: s.measure }],
      dots: true,
      vlines: s.baseline === undefined ? [] : [{ x: s.baseline, cls: "arrival" }], // the value of the model
      xDomain: [s.values[0], s.values[s.values.length - 1]],
      yDomain: [0, (Math.max(0, ...points.map((p) => p[1])) || 1) * 1.08],
    }),
  );
  sec.append(box);
  return sec;
}
