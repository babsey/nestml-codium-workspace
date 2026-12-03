// The Characterisation tab: Run simulates the neuron of the model (for real, with NESTML's Python code) and
// draws the figures of the NESTML model pages; a model that cannot be simulated says so. One page goes through
// the stages in order; what a stage makes for the next ones (the page, helpers) is passed in `c`.
import { run } from "./characterisation-run.mjs";
import { width } from "./characterisation-width.mjs";
import { changes } from "./characterisation-changes.mjs";
import { screen } from "./characterisation-screen.mjs";
import { stored } from "./characterisation-stored.mjs";
import { stop } from "./characterisation-stop.mjs";
import { limit } from "./characterisation-limit.mjs";
import { groups } from "./characterisation-groups.mjs";
import { check } from "./lib.mjs";

export async function characterisation({ browser, server }) {
  const c = { browser, server };
  if (await run(c)) {
    await width(c);
    await changes(c);
    await screen(c);
    await stored(c);
    await stop(c);
    await limit(c);
    await groups(c);
    check("no console or page errors", c.problems.length === 0, c.problems.join("; "));
  }
  await c.page.close();
}
