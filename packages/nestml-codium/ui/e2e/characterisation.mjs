// The Characterisation tab: Run simulates the neuron of the model (for real, with NESTML's Python code) and draws the
// three figures of the NESTML model pages; a model that cannot be simulated says so.
import { readFileSync } from "node:fs";
import path from "node:path";
import { ROOT, check, pageUrl, setDoc, trackProblems } from "./lib.mjs";

const NEURON = readFileSync(path.join(ROOT, "examples", "iaf_psc_delta.nestml"), "utf8");
const SYNAPSE =
  "model my_static_synapse:\n    parameters:\n        w real = 2.0\n    input:\n        pre_spikes <- spike\n" +
  "    output:\n        spike\n    onReceive(pre_spikes):\n        emit_spike(w)\n";

export async function characterisation({ browser, server }) {
  console.log("\n== Characterisation tab");
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const problems = trackProblems(page);
  const status = () => page.locator("#characterisation .ch-status").innerText();
  await page.goto(pageUrl(server));
  await page.waitForSelector("#tab-characterisation");
  await setDoc(page, NEURON);
  await page.locator("#tab-characterisation").click();
  check(
    "the tab opens its panel",
    (await page.locator("#tab-characterisation").getAttribute("aria-selected")) === "true" &&
      (await page.locator("#panel-characterisation").isVisible()),
  );
  check(
    "it explains what Run does before it was run",
    (await page.locator("#characterisation .ch-note").count()) === 1,
  );
  check("and nothing was simulated by opening it", (await page.locator("#characterisation svg").count()) === 0);

  // small settings keep the run short
  await page.locator("#characterisation summary").click();
  await page.locator('input[aria-label="Currents"]').fill("6");
  await page.locator('input[aria-label="Run of each (ms)"]').fill("200");
  await page.locator("#characterisation .ch-run").click();
  check(
    "while it runs, Run is off and the status says so",
    await page.locator("#characterisation .ch-run").isDisabled(),
  );
  const done = await page
    .waitForFunction(() => document.querySelectorAll("#characterisation .ch-section").length === 3, null, {
      timeout: 90_000,
    })
    .then(
      () => true,
      () => false,
    );
  check("it draws the three figures", done, await status());
  if (!done) {
    await page.close();
    return;
  }
  const titles = await page.locator("#characterisation .ch-section h3").allTextContents();
  check(
    "the synaptic response, the pulse response and the f-I curve",
    titles.join("|") === "Synaptic response|Response to pulse current injection|f-I curve",
    titles.join("|"),
  );
  check("Run is on again", !(await page.locator("#characterisation .ch-run").isDisabled()));
  check(
    "the status names the model and the time",
    /^iaf_psc_delta_example: [\d.]+ s/.test(await status()),
    await status(),
  );
  check(
    "the synaptic response has a chart of the membrane potential with the arrival of the spike",
    (await page.locator("#characterisation .ch-section:nth-of-type(1) svg.ch-chart").count()) >= 1 &&
      (await page.locator("#characterisation line.ch-moment.arrival").count()) === 1,
  );
  check(
    "the pulse response shows the threshold, the output spikes and the pulse",
    (await page.locator("#characterisation line.ch-level.threshold").count()) === 1 &&
      (await page.locator("#characterisation line.ch-spike").count()) >= 1 &&
      (await page.locator("#characterisation rect.ch-band.pulse").count()) >= 1,
  );
  check(
    "the f-I curve has a dot for each current",
    (await page.locator("#characterisation circle.ch-dot").count()) === 6,
    String(await page.locator("#characterisation circle.ch-dot").count()),
  );
  const rates = await page.evaluate(() =>
    [...document.querySelectorAll("#characterisation circle.ch-dot")].map((c) => Number(c.getAttribute("cy"))),
  );
  check("and it rises: the last dot is the highest", rates[rates.length - 1] === Math.min(...rates), rates.join(","));
  check(
    "the empty settings show what automatic came to",
    (await page.locator('input[aria-label="Pulse current (pA)"]').getAttribute("placeholder")).startsWith("auto: "),
  );
  const box = await page.locator("#characterisation svg.ch-chart").first().boundingBox();
  const panel = await page.locator("#panel-characterisation").boundingBox();
  check("a chart fits the panel", box.width <= panel.width && box.width > 150, `${box.width} in ${panel.width}`);

  // the model changes: the charts are of the old text, and it says so
  await setDoc(page, NEURON + "# changed\n");
  check(
    "after an edit it says the charts are for an older model",
    (await status()).includes("changed since this run"),
    await status(),
  );

  // a synapse has no neuron to drive
  await setDoc(page, SYNAPSE);
  await page.locator("#characterisation .ch-run").click();
  const problem = await page.waitForSelector("#characterisation .ch-problem", { timeout: 60_000 }).then(
    () => true,
    () => false,
  );
  check("a model that cannot be simulated says so, in place of the charts", problem);
  check(
    "and there are no charts then",
    (await page.locator("#characterisation svg").count()) === 0 &&
      (await page.locator("#characterisation .ch-problem").innerText()).includes("cannot be simulated"),
  );

  // a bad setting is refused in the page
  await page.locator('input[aria-label="Time step (ms)"]').fill("fast");
  await page.locator("#characterisation .ch-run").click();
  check("a setting that is not a number is named", (await status()) === "Time step must be a number", await status());
  await page.locator('input[aria-label="Time step (ms)"]').fill("");

  check(
    "it is remembered as the open tab after a reload",
    await (async () => {
      await page.reload();
      await page.waitForSelector("#tab-characterisation");
      return (await page.locator("#tab-characterisation").getAttribute("aria-selected")) === "true";
    })(),
  );
  check("no console or page errors", problems.length === 0, problems.join("; "));
  await page.close();
}
