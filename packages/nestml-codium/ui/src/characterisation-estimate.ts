// How long a run will take, before it is made: the simulated time of the figures that would be made, in time steps, over
// the speed of the last run (steps a second). A guess, and said to be: the model decides how fast a step is.

import type { CharOptions, Characterisation, ScreenOptions } from "./api";
import type { GroupId } from "./characterisation-groups";

export const RUN_LIMIT_S = 150; // the limit of the whole run when the setting `run_budget` is not typed (`runner.TIMEOUT_S`)
export const GUESS_STEPS_PER_S = 100_000; // before a run has shown the speed: a slow guess (a simple neuron does 300 000)
const ONSET_RUNS = 15; // the search for the onset current: runs of 300 ms
const ONSET_MS = 300;

// what the server uses for a setting that is not typed (`options.py` DEFAULTS), for the ones that decide the work
const DEFAULTS: Record<string, number> = {
  step: 0.1,
  pulse_total: 250,
  ramp_duration: 500,
  noise_duration: 500,
  fi_points: 21,
  fi_duration: 500,
  fi_fine_before: 10,
  fi_fine_after: 10,
  train_duration: 500,
  mix_duration: 500,
  sweep_points: 11,
  sweep_duration: 1000,
  screen_points: 9,
  screen_points2: 4,
  screen_duration: 300,
  screen_measure: 0,
};

/** The simulated milliseconds of each figure for these settings (*ports*: the spike ports of the model, 1 if unknown). */
export function workMs(options: Partial<CharOptions>, parts: readonly GroupId[], ports = 1, hasCurrent = true): number {
  const n = (key: string): number => {
    const v = (options as Record<string, unknown>)[key];
    return typeof v === "number" && Number.isFinite(v) ? v : DEFAULTS[key];
  };
  // each panel of the screen is a screen of its own; the settings that are not in a panel are the one panel
  const panels = options.screens?.length ? options.screens : [options];
  const screen = panels.reduce((sum, panel) => {
    const own = (key: keyof ScreenOptions): number => {
      const v = panel[key];
      return typeof v === "number" && Number.isFinite(v) ? v : DEFAULTS[key];
    };
    const grid = own("screen_points") * (panel.screen_param2 ? own("screen_points2") : 1);
    const measure = panel.screen_measure ?? "rate";
    return (
      sum + grid * (measure === "psp" ? 100 : measure === "onset" ? ONSET_RUNS * ONSET_MS : own("screen_duration"))
    );
  }, 0);
  const per: Record<GroupId, number> = {
    psp: 200 * ports,
    train: n("train_duration") * ports,
    mix: ports > 1 ? n("mix_duration") : 0, // one run with every port
    sweep: n("sweep_points") * n("sweep_duration") * ports,
    pulse: hasCurrent ? n("pulse_total") : 0,
    ramp: hasCurrent ? n("ramp_duration") : 0,
    noise: hasCurrent ? n("noise_duration") : 0,
    fi: hasCurrent ? (n("fi_points") + n("fi_fine_before") + n("fi_fine_after") + 1) * n("fi_duration") : 0,
    screen,
  };
  const currentFigures = parts.some((p) => ["pulse", "ramp", "noise", "fi"].includes(p));
  const search = hasCurrent && currentFigures ? ONSET_RUNS * ONSET_MS : 0; // the onset is searched once for them
  return parts.reduce((sum, p) => sum + per[p], search);
}

/** The estimate in seconds: the work in steps over the speed. */
export function seconds(ms: number, step: number, speed: number): number {
  return ms / step / speed;
}

export class Estimate {
  private speed = GUESS_STEPS_PER_S;
  private measured = false;

  /** A run that made *ms* of simulation (at *step*) took *took* seconds: that is the speed from now on. */
  learn(ms: number, step: number, took: number): void {
    if (ms <= 0 || took < 0.5) return; // a run served from files tells nothing
    this.speed = ms / step / took;
    this.measured = true;
  }

  /** The text for the settings and the figures that would be made, and whether it passes the limit of the run. */
  text(
    options: Partial<CharOptions>,
    parts: readonly GroupId[],
    result: Characterisation | null,
  ): { text: string; long: boolean } {
    if (!parts.length) return { text: "", long: false };
    const step = typeof options.step === "number" && options.step > 0 ? options.step : DEFAULTS.step;
    const ports = result?.spike_ports ? Math.max(1, result.spike_ports.length) : 1;
    const hasCurrent = result ? result.current != null : true;
    const secs = seconds(workMs(options, parts, ports, hasCurrent), step, this.speed);
    const limit = typeof options.run_budget === "number" && options.run_budget > 0 ? options.run_budget : RUN_LIMIT_S;
    const long = secs > limit;
    const shown =
      secs < 1 ? "under 1 s" : secs < 90 ? `about ${Math.round(secs)} s` : `about ${Math.round(secs / 6) / 10} min`;
    const how = this.measured ? "" : " (a guess: the speed is known after a run)";
    return {
      text: long
        ? `Estimated ${shown}: more than the limit of ${limit} s for a run${how}. Make the figures smaller or raise the limit.`
        : `Estimated ${shown}${how}`,
      long,
    };
  }
}
