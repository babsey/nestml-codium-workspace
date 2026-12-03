// the first run: the tab opens, Run draws the figures, what each figure shows, the width of the panel.
import { readFileSync } from "node:fs";
import { check, pageUrl, setDoc, trackProblems } from "./lib.mjs";
import { NEURON } from "./characterisation-models.mjs";

export async function run(c) {
  const { browser, server } = c;
  console.log("\n== Characterisation tab");
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const problems = trackProblems(page);
  c.page = page; // the entry closes it, also when the first run fails
  // a run is over when Run is back, the four sections are there and none of them is waiting ("Computing…")
  await page.addInitScript(() => {
    window.__charDone = () => {
      // the figures that are open have their plots (a figure that is closed is not made), and nothing is being made
      const open = [...document.querySelectorAll("#characterisation .ch-group")].filter((g) => g.open && !g.hidden);
      return (
        document.querySelector("#characterisation .ch-run")?.textContent === "Run" &&
        open.length > 0 &&
        open.every((g) => g.querySelector(".ch-group-body").childNodes.length > 0) &&
        !document.querySelector("#characterisation .ch-wait")
      );
    };
  });
  // what the page asks the server to make: the parts of each request to the stream (null: all of them)
  const asked = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/characterisation/stream")) asked.push(JSON.parse(r.postData() ?? "{}").parts ?? null);
  });
  const requests = () => asked.splice(0).map((parts) => parts && parts.join(","));
  /**
   * Fill a setting: its group and its Settings are opened first (they are closed at first, the fields are hidden). Enter
   * commits it: once charts are drawn that makes the figures that depend on it again; with *settle* the run it starts is
   * waited for (before the first run nothing starts).
   */
  const VIEW_OF = { psp: "synapse", train: "synapse", sweep: "synapse" };
  /** Show a view (its open figures that have no plot are made: wait for them). */
  const view = async (name) => {
    const button = page.locator(`#characterisation .ch-view[data-view="${name}"]`);
    if ((await button.getAttribute("aria-selected")) === "true") return;
    const drawn = (await page.locator("#characterisation svg.ch-chart").count()) > 0; // before a run nothing is made
    await button.click();
    if (drawn) await page.waitForFunction(() => window.__charDone(), null, { timeout: 90_000 });
  };
  /** Show the view that has a figure. */
  const show = (part) => view(VIEW_OF[part] ?? "stimuli");
  const setting = async (label, value, { settle = false } = {}) => {
    const input = page.locator(`#characterisation input[aria-label="${label}"]`);
    const part = await input.evaluate((i) => i.closest(".ch-group")?.dataset.part ?? null);
    if (part) await show(part); // its figure is in a view: the field is shown there
    await input.evaluate((i) => {
      for (let d = i.closest("details"); d; d = d.parentElement?.closest("details")) d.open = true;
    });
    await input.fill(value);
    await input.press("Enter");
    if (settle) await page.waitForFunction(() => window.__charDone(), null, { timeout: 90_000 });
  };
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
    (await page.locator("#characterisation .ch-body .ch-note").count()) === 1,
  );
  check("and nothing was simulated by opening it", (await page.locator("#characterisation svg").count()) === 0);

  // small settings keep the run short
  await setting("Currents", "6");
  await setting("Run of each (ms)", "200");
  await setting("Sweep rates", "5");
  await setting("Sweep run (ms)", "500");
  await page.locator("#characterisation .ch-run").click();
  check(
    "while it runs, Run is a Stop button",
    (await page.locator("#characterisation .ch-run").innerText()) === "Stop",
    await page.locator("#characterisation .ch-run").innerText(),
  );
  const done = await page
    .waitForFunction(() => window.__charDone(), null, {
      timeout: 90_000,
    })
    .then(
      () => true,
      () => false,
    );
  check("it draws the three figures", done, await status());
  if (!done) {
    return false;
  }
  const titles = () =>
    page.locator("#characterisation .ch-group:not([hidden]) > summary.ch-group-title").allTextContents();
  check(
    "the first view is the synapse: the synaptic response, the spike train and the rate sweep, and the others are hidden",
    (await titles()).join("|") === "Synaptic response|Response to a spike train|Output rate against input rate" &&
      (await page.locator("#characterisation .ch-view.selected").innerText()) === "Synapse" &&
      (await page.locator("#characterisation .ch-view").count()) === 2,
    (await titles()).join("|"),
  );
  check("Run is back when it is done", (await page.locator("#characterisation .ch-run").innerText()) === "Run");
  check(
    "the status names the model and the time",
    /^iaf_psc_delta_example: [\d.]+ s/.test(await status()),
    await status(),
  );
  check(
    "the synaptic response has a chart of the membrane potential with the arrival of the spike",
    (await page.locator("#characterisation .ch-group[data-part='psp'] .ch-group-body svg.ch-chart").count()) >= 1 &&
      (await page
        .locator("#characterisation .ch-group[data-part='psp'] .ch-group-body line.ch-moment.arrival")
        .count()) === 1,
  );
  // a chart can be saved: as an SVG that looks as it does on the screen, and as the numbers
  const pspChart = "#characterisation .ch-group[data-part='psp'] .ch-group-body .ch-chart-wrap";
  const saved = async (label) => {
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.locator(`${pspChart} .ch-export-btn`, { hasText: label }).first().click(),
    ]);
    return [download.suggestedFilename(), readFileSync(await download.path(), "utf8")];
  };
  const [svgName, svgText] = await saved("SVG");
  check(
    "a chart is saved as an SVG file with its style in it",
    svgName === "characterisation-psp-1.svg" &&
      svgText.startsWith("<svg") &&
      svgText.includes('xmlns="http://www.w3.org/2000/svg"') &&
      /<path[^>]*class="ch-line main"[^>]*style="[^"]*stroke:\s*rgb/.test(svgText),
    `${svgName} ${svgText.slice(0, 60)}`,
  );
  const [csvName, csvText] = await saved("CSV");
  const csvRows = csvText.trim().split("\n");
  check(
    "and as CSV: the axes as header, a row for each point",
    csvName === "characterisation-psp-1.csv" &&
      csvRows[0] === "series,t (ms),V_m (mV)" &&
      csvRows.length > 50 &&
      csvRows[1].split(",").length === 3,
    `${csvName} ${csvRows.slice(0, 2).join(" | ")} (${csvRows.length} rows)`,
  );
  const opacity = () =>
    page
      .locator(`${pspChart} .ch-export`)
      .first()
      .evaluate((e) => getComputedStyle(e).opacity);
  await page.evaluate(() => document.activeElement?.blur()); // a clicked button keeps the bar shown (focus)
  await page.mouse.move(2, 2);
  await page.waitForFunction(
    (sel) => getComputedStyle(document.querySelector(`${sel} .ch-export`)).opacity === "0",
    pspChart,
  );
  const hidden = await opacity();
  await page.locator(`${pspChart} svg`).first().hover();
  await page.waitForFunction(
    (sel) => getComputedStyle(document.querySelector(`${sel} .ch-export`)).opacity === "1",
    pspChart,
  );
  check("the buttons are shown only when the chart is hovered", hidden === "0" && (await opacity()) === "1");
  await page.mouse.move(2, 2);
  const trainSection = "#characterisation .ch-group[data-part='train'] .ch-group-body";
  const trainNote = await page.locator(`${trainSection} .ch-note`).first().innerText();
  check(
    "the spike train says its rate and what went in and out",
    /^Poisson train \(seed 1\): \d+ spikes in/.test(trainNote) &&
      (await page.locator(`${trainSection} h4`).innerText()).includes("200 Hz"),
    trainNote,
  );
  const marks = await page.locator(`${trainSection} line.ch-input`).count();
  check(
    "the spikes that go in are marked at the bottom of the plot: about rate times duration, 200 Hz for 500 ms",
    marks > 60 && marks < 140,
    String(marks),
  );
  check(
    "and the neuron answers with spikes of its own",
    (await page.locator(`${trainSection} line.ch-spike`).count()) >= 1,
  );
  check(
    "the automatic weight of the train is shown in its empty field",
    (await page.locator('input[aria-label="Train weight"]').getAttribute("placeholder")).startsWith("auto: "),
  );
  const sweepSection = "#characterisation .ch-group[data-part='sweep'] .ch-group-body";
  check(
    "the rate sweep has a dot for each input rate, and the output rate rises with the input rate",
    (await page.locator(`${sweepSection} circle.ch-dot`).count()) === 5 &&
      (await page
        .locator(`${sweepSection} circle.ch-dot`)
        .evaluateAll((cs) => cs.map((c) => Number(c.getAttribute("cy"))))
        .then((ys) => ys[ys.length - 1] === Math.min(...ys) && ys[0] === Math.max(...ys))),
  );
  check(
    "it names the axes, and marks the rate of the spike train above",
    (await page.locator(`${sweepSection} svg.ch-chart text.ch-axis`).allTextContents()).join("|") ===
      "input rate (Hz)|output rate (Hz)" &&
      (await page.locator(`${sweepSection} line.ch-moment.arrival`).count()) === 1,
  );
  check(
    "and says what the trains were",
    (await page.locator(`${sweepSection} .ch-note`).first().innerText()).startsWith(
      "Poisson trains of 5 rates from 0 to 400 Hz",
    ),
    await page.locator(`${sweepSection} .ch-note`).first().innerText(),
  );
  check(
    "the empty top rate shows what automatic came to: twice the rate of the train",
    (await page.locator('input[aria-label="Sweep top rate (Hz)"]').getAttribute("placeholder")) === "auto: 400",
  );
  // the stimuli are another view: choosing it makes the figures that are open there and have no plot
  await page.locator("#characterisation .ch-view[data-view='stimuli']").click();
  await page
    .waitForFunction(() => window.__charDone(), null, { timeout: 30_000 })
    .catch(async (e) => {
      console.log(await page.evaluate(() => document.querySelector("#characterisation").innerText.slice(0, 1500)));
      throw e;
    });
  check(
    "the stimuli view: the pulse, the ramp, the noise and the f-I curve",
    (await titles()).join("|") ===
      "Response to pulse current injection|Response to a current ramp|Response to a noisy current|f-I curve",
    (await titles()).join("|"),
  );
  check(
    "the pulse response shows the threshold, the output spikes and the pulse",
    (await page
      .locator("#characterisation .ch-group[data-part='pulse'] .ch-group-body line.ch-level.threshold")
      .count()) === 1 &&
      (await page.locator("#characterisation .ch-group[data-part='pulse'] .ch-group-body line.ch-spike").count()) >=
        1 &&
      (await page
        .locator("#characterisation .ch-group[data-part='pulse'] .ch-group-body rect.ch-band.pulse")
        .count()) >= 1,
  );
  const fiDots = (chart) =>
    page.locator(
      `#characterisation .ch-group[data-part='fi'] .ch-group-body svg.ch-chart:nth-of-type(${chart}) circle.ch-dot`,
    );
  const curveCharts = page.locator("#characterisation .ch-group[data-part='fi'] .ch-group-body svg.ch-chart");
  check(
    "the f-I curve is a chart of the whole curve and a zoom on the onset",
    (await curveCharts.count()) === 2,
    String(await curveCharts.count()),
  );
  // 6 currents in even steps (0, 150, ... 750), none in the fine segment, plus 21 currents 1 pA apart around the onset (10 below, 375 itself, 10 above)
  check(
    "the whole curve has a dot for each even current and each fine one",
    (await curveCharts.nth(0).locator("circle.ch-dot").count()) === 27,
    String(await curveCharts.nth(0).locator("circle.ch-dot").count()),
  );
  check(
    "the zoom has the 21 fine currents: 10 below the rheobase, the rheobase, 10 above",
    (await curveCharts.nth(1).locator("circle.ch-dot").count()) === 21 &&
      (
        await page.locator("#characterisation .ch-group[data-part='fi'] .ch-group-body .ch-note").nth(1).innerText()
      ).includes("21 currents, 1 pA apart, from 365 to 385 pA"),
    await page.locator("#characterisation .ch-group[data-part='fi'] .ch-group-body .ch-note").nth(1).innerText(),
  );
  const zoomEdges = await curveCharts.nth(1).evaluate((svg) => {
    const frame = svg.querySelector("rect.ch-frame");
    const left = Number(frame.getAttribute("x"));
    const right = left + Number(frame.getAttribute("width"));
    const cx = [...svg.querySelectorAll("circle.ch-dot")].map((c) => Number(c.getAttribute("cx")));
    return { left, right, first: cx[0], last: cx[cx.length - 1] };
  });
  check(
    "the axis of the zoom runs from the smallest to the largest current",
    Math.abs(zoomEdges.first - zoomEdges.left) < 0.5 && Math.abs(zoomEdges.last - zoomEdges.right) < 0.5,
    JSON.stringify(zoomEdges),
  );
  const rates = await curveCharts
    .nth(0)
    .locator("circle.ch-dot")
    .evaluateAll((cs) => cs.map((c) => Number(c.getAttribute("cy"))));
  check("and it rises: the last dot is the highest", rates[rates.length - 1] === Math.min(...rates), rates.join(","));
  const fineRates = await curveCharts
    .nth(1)
    .locator("circle.ch-dot")
    .evaluateAll((cs) => cs.map((c) => Number(c.getAttribute("cy"))));
  // dots are in order of current: 365 ... 375 (the rheobase, index 10) ... 385; a higher rate is a smaller cy
  check(
    "no rate at or below the rheobase, and a jump at the first current above it",
    fineRates[0] === fineRates[10] && fineRates[10] - fineRates[11] > 10,
    [fineRates[0], fineRates[10], fineRates[11]].join(","),
  );
  check(
    "the empty settings show what automatic came to",
    (await page.locator('input[aria-label="Pulse current (pA)"]').getAttribute("placeholder")).startsWith("auto: "),
  );
  // the variable picker: which state variables the trace charts show, without a new run
  const trainCharts = () =>
    page.locator("#characterisation .ch-group[data-part='train'] .ch-group-body svg.ch-chart").count();
  const variable = (name) =>
    page.locator("#characterisation .ch-var", { hasText: new RegExp(`^${name}`) }).locator("input");
  check(
    "the picker lists the variables of the model and says the choice is automatic",
    (await page.locator("#characterisation .ch-vars summary").innerText()) === "Variables (2 of 2, automatic)",
    await page.locator("#characterisation .ch-vars summary").innerText(),
  );
  await page.locator("#characterisation .ch-vars summary").click();
  check(
    "both variables are checked, with their units",
    (await page.locator("#characterisation .ch-var input:checked").count()) === 2,
  );
  check("the spike train shows both, the membrane potential and the refractory timer", (await trainCharts()) === 2);
  await variable("refr_t").uncheck();
  check(
    "unchecking a variable takes its charts away at once, from all the figures",
    (await trainCharts()) === 1 &&
      (await page
        .locator("#characterisation .ch-group[data-part='train'] .ch-group-body svg.ch-chart")
        .first()
        .getAttribute("aria-label")) === "V_m (mV) against t (ms)" &&
      (await page
        .locator("#characterisation .ch-group[data-part='pulse'] .ch-group-body svg.ch-chart[aria-label^='refr_t']")
        .count()) === 0,
  );
  check(
    "the summary counts them and is no longer automatic",
    (await page.locator("#characterisation .ch-vars summary").innerText()) === "Variables (1 of 2)",
  );
  check(
    "nothing was run again",
    (await page.locator("#characterisation .ch-run").innerText()) === "Run" && (await status()).includes(" s"),
  );
  await variable("V_m").click(); // the last one: back to the automatic choice (the box is checked again: click, do not uncheck)
  check(
    "unchecking the last one goes back to automatic",
    (await trainCharts()) === 2 &&
      (await page.locator("#characterisation .ch-vars summary").innerText()).endsWith("automatic)"),
    `${await trainCharts()} charts, ${await page.locator("#characterisation .ch-vars summary").innerText()}`,
  );
  await variable("V_m").click(); // in the automatic choice both are checked: this one is taken away
  check(
    "a variable can be shown without the main one",
    (await page
      .locator("#characterisation .ch-group[data-part='psp'] .ch-group-body svg.ch-chart")
      .first()
      .getAttribute("aria-label")) === "refr_t (ms) against t (ms)",
  );
  check(
    "the choice is kept in the browser, by name",
    (await page.evaluate(() => localStorage.getItem("nestml-codium-characterisation-variables"))) === '["refr_t"]',
  );
  await page.locator("#characterisation .ch-var-auto").click();
  check(
    "the Automatic button goes back to the main variable and those that change",
    (await page.locator("#characterisation .ch-vars summary").innerText()) === "Variables (2 of 2, automatic)" &&
      (await trainCharts()) === 2,
  );
  const chartWidth = () =>
    page.evaluate(
      () =>
        document.querySelector("#characterisation .ch-group:not([hidden]) svg.ch-chart")?.getBoundingClientRect()
          .width ?? 0,
    );
  const bodyWidth = () =>
    page.evaluate(() => document.querySelector("#characterisation .ch-body")?.getBoundingClientRect().width ?? 0);
  const narrow = await chartWidth();
  check(
    "a chart is as wide as the panel",
    Math.abs(narrow - (await bodyWidth())) <= 24 && narrow > 150,
    `${narrow} in ${await bodyWidth()}`,
  );
  const textSize = () =>
    page
      .locator("#characterisation .ch-group:not([hidden]) svg.ch-chart text.ch-tick")
      .first()
      .evaluate((t) => {
        const svg = t.ownerSVGElement;
        return (t.getBoundingClientRect().height / svg.getBoundingClientRect().height) * svg.viewBox.baseVal.height;
      });
  const textBefore = await textSize();
  await page.locator("#dock-bottom").click(); // the panel under the editor is much wider
  const widened = await page
    .waitForFunction(
      (n) => {
        const svg = document.querySelector("#characterisation .ch-group:not([hidden]) svg.ch-chart"); // wide, and drawn again for that width
        return (
          svg.getBoundingClientRect().width > n + 150 &&
          Math.abs(svg.viewBox.baseVal.width - svg.getBoundingClientRect().width) < 2
        );
      },
      narrow,
      { timeout: 5000 },
    )
    .then(
      () => true,
      () => false,
    );
  check("when the panel gets wider the charts follow it", widened, `${narrow} -> ${await chartWidth()}`);
  check(
    "and the plot gets the room, not the text: its size does not change",
    Math.abs((await textSize()) - textBefore) < 0.6,
    `${textBefore} -> ${await textSize()}`,
  );
  check(
    "the charts are as wide as the wider panel too",
    Math.abs((await chartWidth()) - (await bodyWidth())) <= 24,
    `${await chartWidth()} in ${await bodyWidth()}`,
  );
  await page.locator("#dock-right").click();

  Object.assign(c, { asked, requests, setting, status, problems, view, show });
  return true;
}
