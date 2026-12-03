// The parameter screen: one measure of the model against the value of one of its parameters. Text goes in through
// textContent only (the name of a parameter and its unit are model text).

import type { Characterisation } from "./api";
import { drawChart, formatTick } from "./characterisation-chart";
import { unitOf, withUnit } from "./characterisation-model";
import { DEFAULT_WIDTH, section, tall } from "./characterisation-parts";
import { el } from "./dom";

const MAX_FAMILY = 7; // the curves of a second parameter (the setting allows 7 values)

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
  const two = s.grid !== undefined && s.values2 !== undefined;
  const second = two
    ? `, for each of ${s.values2!.length} values of ${s.param2} (from ${formatTick(s.values2![0])} to ` +
      `${formatTick(s.values2![s.values2!.length - 1])}${s.unit2 ? " " + s.unit2 : ""}, the model has ${formatTick(s.baseline2 ?? 0)})`
    : "";
  sec.append(
    el(
      "p",
      "ch-note",
      `${s.param} from ${formatTick(s.values[0])} to ${formatTick(s.values[s.values.length - 1])}${unit ? " " + unit : ""} ` +
        `(${s.values.length} values, the model has ${formatTick(s.baseline ?? 0)})${second}, each ` +
        `${formatTick(s.duration ?? 0)} ms: ${name.text}.`,
    ),
  );
  const pointsOf = (results: (number | null)[]): [number, number][] =>
    s.values.flatMap((x, i) => (results[i] == null ? [] : [[x, results[i] as number] as [number, number]]));
  const rows: { label: string; results: (number | null)[]; cls: string }[] = two
    ? s.values2!.map((v, j) => ({
        label: `${s.param2} = ${formatTick(v)}${s.unit2 ? " " + s.unit2 : ""}`,
        results: s.grid![j] ?? [],
        cls: `main fam-${Math.min(j, MAX_FAMILY - 1)}`,
      }))
    : [{ label: s.measure, results: s.results, cls: "main" }];
  const lines = rows.map((x) => ({ points: pointsOf(x.results), cls: x.cls, name: x.label }));
  const shown = lines.reduce((n, l) => n + l.points.length, 0);
  const missing = rows.reduce((n, x) => n + x.results.filter((v) => v == null).length, 0);
  if (missing > 0 && shown + missing > 0) {
    sec.append(
      el(
        "p",
        "ch-note",
        `${missing} of the values have no ${s.measure === "onset" ? "onset (the neuron did not fire)" : "result"}.`,
      ),
    );
  }
  const top = Math.max(0, ...lines.flatMap((l) => l.points.map((p) => p[1])));
  const box = el("div", "ch-charts");
  box.append(
    drawChart({
      width,
      height: tall(150, width),
      xLabel: withUnit(s.param ?? "parameter", unit),
      yLabel: name.axis,
      lines,
      dots: true,
      vlines: s.baseline === undefined ? [] : [{ x: s.baseline, cls: "arrival" }], // the value of the model
      xDomain: [s.values[0], s.values[s.values.length - 1]],
      yDomain: [0, (top || 1) * 1.08],
    }),
  );
  sec.append(box);
  if (two) {
    const legend = el("ul", "ch-legend");
    for (const x of rows) {
      const item = el("li", "");
      item.append(el("span", `ch-swatch ${x.cls}`), document.createTextNode(x.label));
      legend.append(item);
    }
    sec.append(legend);
  }
  return sec;
}
