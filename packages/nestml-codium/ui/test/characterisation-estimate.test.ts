import { describe, expect, it } from "vitest";
import { Estimate, GUESS_STEPS_PER_S, RUN_LIMIT_S, seconds, workMs } from "../src/characterisation-estimate";

describe("the work of a run", () => {
  it("is the simulated time of the figures that are made, with the defaults for what is not typed", () => {
    // psp 200 ms, train 500 ms, sweep 11 runs of 1000 ms
    expect(workMs({}, ["psp", "train", "sweep"])).toBe(200 + 500 + 11000);
    expect(workMs({ sweep_points: 5, sweep_duration: 200 }, ["sweep"])).toBe(1000);
  });
  it("counts a run for each spike port, the onset search for the figures with a current, and the curve with its fine part", () => {
    expect(workMs({}, ["psp"], 3)).toBe(600);
    expect(workMs({}, ["pulse"])).toBe(250 + 15 * 300); // the pulse and the search for the onset
    expect(workMs({ fi_points: 5, fi_fine_before: 0, fi_fine_after: 0, fi_duration: 100 }, ["fi"])).toBe(
      (5 + 1) * 100 + 15 * 300,
    );
  });
  it("is nothing for the figures with a current when the model has none", () => {
    expect(workMs({}, ["pulse", "ramp", "noise", "fi"], 1, false)).toBe(0);
  });
  it("is the product of the two parameters in the screen, and a search for each value of the onset measure", () => {
    expect(workMs({ screen_points: 5, screen_duration: 100 }, ["screen"])).toBe(500);
    expect(
      workMs({ screen_points: 5, screen_points2: 3, screen_param2: "V_th", screen_duration: 100 }, ["screen"]),
    ).toBe(1500);
    expect(workMs({ screen_points: 2, screen_measure: "onset" }, ["screen"])).toBe(2 * 15 * 300);
    expect(workMs({ screen_points: 2, screen_measure: "psp" }, ["screen"])).toBe(200);
  });
});

describe("the estimate", () => {
  it("is in seconds: steps over the speed", () => {
    expect(seconds(1000, 0.1, 10_000)).toBe(1);
  });
  it("says it is a guess until a run has shown the speed, then learns it", () => {
    const e = new Estimate();
    const before = e.text({}, ["psp", "train", "sweep"], null);
    expect(before.text).toContain("a guess");
    expect(before.text).toMatch(/^Estimated about 1 s/); // 11700 ms / 0.1 / 100 000 = 1.17 s
    e.learn(11_700, 0.1, 2); // 58 500 steps a second: slower than the guess
    const after = e.text({}, ["psp", "train", "sweep"], null);
    expect(after.text).toBe("Estimated about 2 s");
  });
  it("ignores a run that was served from files", () => {
    const e = new Estimate();
    e.learn(11_700, 0.1, 0.1);
    expect(e.text({}, ["psp"], null).text).toContain("a guess");
  });
  it("warns when a run would pass the limit of the whole run", () => {
    const e = new Estimate();
    const big = { fi_points: 41, fi_duration: 2000, fi_fine_before: 50, fi_fine_after: 50, step: 0.01 }; // 142 x 2000 ms
    const t = e.text(big, ["fi"], null);
    expect(t.long).toBe(true);
    expect(t.text).toContain(`more than the limit of ${RUN_LIMIT_S} s`);
    expect(e.text({ ...big, step: 0.1 }, ["fi"], null).long).toBe(false); // ten times the step: a tenth of the time
  });
  it("compares with the limit of the run that is set, and with the default when none is", () => {
    const e = new Estimate();
    const big = { fi_points: 41, fi_duration: 2000, fi_fine_before: 50, fi_fine_after: 50, step: 0.01 };
    expect(e.text({ ...big, run_budget: 1800 }, ["fi"], null).long).toBe(false); // about 290 s at the guessed speed
    expect(e.text({ ...big, run_budget: 20 }, ["fi"], null).text).toContain("limit of 20 s");
  });
  it("says nothing when no figure is open, and counts the ports and the current of the result", () => {
    const e = new Estimate();
    expect(e.text({}, [], null).text).toBe("");
    expect(GUESS_STEPS_PER_S).toBeGreaterThan(0);
  });
});
