// The sentences of the Characterisation tab that do not depend on its state (split from `characterisation-panel.ts`).

import type { Characterisation } from "./api";
import { fiProgress, sweepProgress } from "./characterisation-model";

/** What the tab says before anything was run. */
export const INTRO =
  "Run simulates the neuron of this model with NESTML's Python code, as in the figures of the NESTML model pages: " +
  "the response to one spike, the response to a current pulse, and the f-I curve. It takes a few seconds. " +
  "The buttons below choose what is shown: the behaviour of the synapses, or the response to stimuli.";

/** What the status says about a run that went well (nothing when the model could not be simulated). */
export function summaryOf(r: Characterisation): string {
  if (r.verdict !== "ok") return "";
  return `${r.model ?? "model"}: ${r.duration_s} s${r.cached ? " (from the cache)" : ""}`;
}

/** What the status says while a run goes, after the event of a part (null: it says what it said). */
export function progressText(r: Characterisation, part: string): string | null {
  const sweep = sweepProgress(r);
  const fi = fiProgress(r);
  if (part === "sweep_point" && sweep) return `Rate sweep: ${sweep.done} of ${sweep.total} rates…`;
  if (part === "fi_point" && fi) return `f-I curve: ${fi.done} of ${fi.total} currents…`;
  if (part === "screen")
    return `Parameter screen: ${(r.screen ?? []).filter(Boolean).length} of ${r.options?.screens?.length ?? 1} panels…`;
  return null;
}
