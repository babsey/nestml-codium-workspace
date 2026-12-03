// The time limit of a figure: a long f-I curve stops with the points it has and says so, the others are made.
import { check, pageUrl, setDoc } from "./lib.mjs";
import { NEURON } from "./characterisation-models.mjs";

export async function limit(c) {
  const { server, page, setting, view } = c;
  await page.goto(pageUrl(server)); // nothing drawn on this page: the settings below wait for Run
  await page.waitForSelector("#characterisation .ch-group:not([hidden])");
  await setDoc(page, NEURON + "# a model for the time limit\n");
  await setting("Time limit of a figure (s)", "5");
  await setting("Currents", "41");
  await setting("Run of each (ms)", "2000");
  await setting("Time step (ms)", "0.02"); // five times the work for each point: more than the limit of 5 s
  await view("stimuli");
  await page.locator("#characterisation .ch-run").click();
  await page.waitForFunction(() => window.__charDone(), null, { timeout: 90_000 });
  const note = await page.locator("#characterisation .ch-group[data-part='fi'] .ch-limit").innerText();
  const [, done, of] = note.match(/: (\d+) of (\d+) currents are made/) ?? [];
  check(
    "the f-I curve says that its time limit stopped it, and how far it got",
    /^Stopped after \d+(\.\d)? s, the time limit of a figure/.test(note) &&
      Number(done) >= 1 &&
      Number(done) < Number(of),
    note,
  );
  check(
    "it keeps the points it has and the curve does not wait for the rest",
    (await page.locator("#characterisation .ch-group[data-part='fi'] circle.ch-dot").count()) >= Number(done) &&
      (await page.locator("#characterisation .ch-wait").count()) === 0,
  );
  check(
    "the figures before it were made",
    (await page.locator("#characterisation .ch-group[data-part='noise'] svg.ch-chart").count()) >= 1,
  );
  // Run again: the curve goes on from its points, so it gets further (or is whole) instead of starting again
  await page.locator("#characterisation .ch-run").click();
  await page.waitForFunction(() => document.querySelector("#characterisation .ch-run")?.textContent === "Stop");
  await page.waitForFunction(() => window.__charDone(), null, { timeout: 90_000 });
  const again = await page.locator("#characterisation .ch-group[data-part='fi'] .ch-limit").allInnerTexts();
  const [, more] = again[0]?.match(/: (\d+) of \d+ currents are made/) ?? [];
  check(
    "Run goes on from the points it has: the curve gets further than before, or is whole",
    again.length === 0 || Number(more) > Number(done),
    `${done} then ${more ?? "whole"}`,
  );
}
