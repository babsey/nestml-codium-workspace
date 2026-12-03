// The Characterisation tab: Run simulates the neuron of the model (for real, with NESTML's Python code) and draws the
// three figures of the NESTML model pages; a model that cannot be simulated says so.
import { readFileSync } from "node:fs";
import path from "node:path";
import { ROOT, api, check, pageUrl, seedModel, setDoc, trackProblems } from "./lib.mjs";

const NEURON = readFileSync(path.join(ROOT, "examples", "iaf_psc_delta.nestml"), "utf8");
const TWO_PORTS = `model two_ports:
    state:
        V_m mV = E_L
    equations:
        V_m' = -(V_m - E_L) / tau_m + I_stim / C_m
    parameters:
        tau_m ms = 10 ms
        C_m pF = 250 pF
        E_L mV = -70 mV
        V_reset mV = -70 mV
        V_th mV = -55 mV
    input:
        exc_spikes <- excitatory spike
        inh_spikes <- inhibitory spike
        I_stim pA <- continuous
    output:
        spike
    update:
        integrate_odes()
    onReceive(exc_spikes):
        V_m += exc_spikes * 1 mV * s
    onReceive(inh_spikes):
        V_m -= inh_spikes * 1 mV * s
    onCondition(V_m >= V_th):
        V_m = V_reset
        emit_spike()
`;
const SYNAPSE =
  "model my_static_synapse:\n    parameters:\n        w real = 2.0\n    input:\n        pre_spikes <- spike\n" +
  "    output:\n        spike\n    onReceive(pre_spikes):\n        emit_spike(w)\n";

export async function characterisation({ browser, server }) {
  console.log("\n== Characterisation tab");
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const problems = trackProblems(page);
  // a run is over when Run is back, the four sections are there and none of them is waiting ("Computing…")
  await page.addInitScript(() => {
    window.__charDone = () => {
      // the figures that are open have their plots (a figure that is closed is not made), and nothing is being made
      const open = [...document.querySelectorAll("#characterisation .ch-group")].filter((g) => g.open);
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
  const setting = async (label, value, { settle = false } = {}) => {
    const input = page.locator(`#characterisation input[aria-label="${label}"]`);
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
    await page.close();
    return;
  }
  const titles = await page.locator("#characterisation .ch-group > summary.ch-group-title").allTextContents();
  check(
    "the synaptic response, the spike train, the pulse response and the f-I curve",
    titles.join("|") ===
      "Synaptic response|Response to a spike train|Output rate against input rate|Response to pulse current injection|f-I curve",
    titles.join("|"),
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
    page.evaluate(() => document.querySelector("#characterisation svg.ch-chart")?.getBoundingClientRect().width ?? 0);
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
      .locator("#characterisation svg.ch-chart text.ch-tick")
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
        const svg = document.querySelector("#characterisation svg.ch-chart"); // wide, and drawn again for that width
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

  // a change of a setting makes only the figures that depend on it again
  await page.evaluate(() => {
    window.__waited = new Set(); // the groups that had a "Computing…" in them at some time
    const root = document.querySelector("#characterisation");
    new MutationObserver(() => {
      for (const g of root.querySelectorAll(".ch-group"))
        if (g.querySelector(".ch-group-body .ch-wait")) window.__waited.add(g.dataset.part);
    }).observe(root, { subtree: true, childList: true });
  });
  const waited = () => page.evaluate(() => [...window.__waited].sort().join("|"));
  const forget = () => page.evaluate(() => window.__waited.clear());
  const bodies = () =>
    page.evaluate(() =>
      Object.fromEntries(
        [...document.querySelectorAll("#characterisation .ch-group")].map((g) => [
          g.dataset.part,
          g.querySelector(".ch-group-body").innerHTML.replace(/ch-clip-[a-z0-9]+/g, "clip"), // the clip ids are random
        ]),
      ),
    );
  await page.waitForFunction(() => {
    // the charts are drawn for the width of the panel (the dock was just changed back)
    const svg = document.querySelector("#characterisation svg.ch-chart");
    return svg && Math.abs(svg.viewBox.baseVal.width - svg.getBoundingClientRect().width) < 2;
  });
  let was = await bodies();
  await setting("Pulse current (pA)", "400", { settle: true });
  let now = await bodies();
  check(
    "changing the pulse current makes the pulse response again and no other figure",
    (await waited()) === "pulse",
    await waited(),
  );
  check(
    "the other figures are exactly as they were, the pulse response is new",
    ["psp", "train", "sweep", "fi"].every((k) => now[k] === was[k]) && now.pulse !== was.pulse,
    ["psp", "train", "sweep", "fi", "pulse"].filter((k) => now[k] !== was[k]).join(","),
  );
  check("and it has the new current", now.pulse.includes("400 pA from 50 to 150 ms"));
  await forget();
  was = now;
  await setting("Largest current (pA)", "600", { settle: true });
  now = await bodies();
  check(
    "changing the largest current of the f-I curve makes that curve again and no other figure",
    (await waited()) === "fi",
    await waited(),
  );
  check(
    "the others are as they were",
    ["psp", "train", "sweep", "pulse"].every((k) => now[k] === was[k]) && now.fi !== was.fi,
  );
  await forget();
  was = now;
  await setting("Spike weight", "3", { settle: true });
  now = await bodies();
  check(
    "changing the weight of the synaptic response makes that figure again and no other",
    (await waited()) === "psp",
    await waited(),
  );
  check(
    "the others are as they were, the response has the weight",
    ["train", "sweep", "pulse", "fi"].every((k) => now[k] === was[k]) && now.psp.includes("weight 3"),
  );
  await forget();
  was = now;
  await setting("Train rate (Hz)", "100", { settle: true });
  now = await bodies();
  check(
    "changing the rate of the spike train makes the train and the sweep (which takes its weights) again, not the rest",
    (await waited()) === "sweep|train",
    await waited(),
  );
  check(
    "the other figures are as they were, the train has the new rate",
    ["psp", "pulse", "fi"].every((k) => now[k] === was[k]) && now.train.includes("100 Hz"),
  );
  await forget();
  was = now;
  await setting("Train run (ms)", "250", { settle: true });
  now = await bodies();
  check(
    "the length of the train does not change the sweep: it comes back as it was",
    now.sweep === was.sweep && now.train !== was.train,
  );
  check(
    "no other figure was made again: the status does not say the code was generated again",
    !(await status()).startsWith("Generating"),
    await status(),
  );
  await forget();
  await setting("Time step (ms)", "0.2", { settle: true });
  check(
    "the time step is for every figure: all of them again",
    (await waited()) === "fi|psp|pulse|sweep|train",
    await waited(),
  );
  await setting("Time step (ms)", "", { settle: true });
  await setting("Pulse current (pA)", "", { settle: true }); // back to the automatic ones
  await setting("Largest current (pA)", "", { settle: true });
  await setting("Spike weight", "", { settle: true });
  await setting("Train rate (Hz)", "", { settle: true });
  await setting("Train run (ms)", "", { settle: true });

  // the bar with Run and the status stays at the top while the charts scroll
  const barTop = () =>
    page.evaluate(() => {
      const bar = document.querySelector("#characterisation .ch-bar").getBoundingClientRect();
      const body = document.querySelector(".side-body").getBoundingClientRect();
      return {
        bar: Math.round(bar.top),
        body: Math.round(body.top),
        scrollable:
          document.querySelector(".side-body").scrollHeight > document.querySelector(".side-body").clientHeight,
      };
    });
  await page.setViewportSize({ width: 1400, height: 500 }); // short: the figures are longer than the panel
  await page.evaluate(() => (document.querySelector(".side-body").scrollTop = 0));
  const top = await barTop();
  await page.evaluate(() => (document.querySelector(".side-body").scrollTop = 600));
  const scrolled = await barTop();
  check("the figures are longer than the panel here", top.scrollable);
  check(
    "when they scroll, the bar with Run stays at the top of the panel",
    scrolled.bar === scrolled.body && (await page.locator("#characterisation .ch-run").isVisible()),
    JSON.stringify([top, scrolled]),
  );
  check(
    "and it is not covered by the charts: it is above them",
    await page.evaluate(() => {
      const r = document.querySelector("#characterisation .ch-run").getBoundingClientRect();
      return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest(".ch-run") !== null;
    }),
  );
  await page.evaluate(() => (document.querySelector(".side-body").scrollTop = 0));
  await page.setViewportSize({ width: 1400, height: 900 });

  // a figure that is closed is not made, and a figure that is opened and has no plot is
  const group = (part) => `#characterisation .ch-group[data-part='${part}']`;
  const bodyOf = (part) => page.locator(`${group(part)} .ch-group-body`).evaluate((b) => b.childNodes.length);
  const toggle = (part) => page.locator(`${group(part)} > summary`).click();
  const idle = () =>
    page.waitForFunction(
      () =>
        document.querySelector("#characterisation .ch-run")?.textContent === "Run" &&
        !document.querySelector("#characterisation .ch-wait"),
      null,
      { timeout: 60_000 },
    );
  // do something that makes a run, wait until the request is there (the click is handled a moment later), then until it is over
  const started = async (action) => {
    await action();
    for (let i = 0; i < 100 && asked.length === 0; i++) await page.waitForTimeout(50);
    await idle();
  };
  requests(); // forget what came before
  await toggle("fi");
  await page.waitForTimeout(300);
  check("closing a figure makes nothing", (await requests()).length === 0);
  // the field is in a closed figure: type into it without opening the figure (the helper would open it)
  await page.locator('#characterisation input[aria-label="Largest current (pA)"]').evaluate((i) => {
    i.value = "700";
    i.dispatchEvent(new Event("change"));
  });
  await page.waitForTimeout(500);
  check(
    "changing the settings of a closed figure makes nothing",
    (await requests()).length === 0 && (await status()).includes(" s"),
  );
  check("its old plot is dropped: it is for other settings", (await bodyOf("fi")) === 0);
  await setting("Pulse current (pA)", "450", { settle: true });
  check("an open figure is made by itself, the closed one is not asked for", (await requests()).join("|") === "pulse");
  await started(() => toggle("fi"));
  check("opening it makes it, and it alone", (await requests()).join("|") === "fi" && (await bodyOf("fi")) > 0);
  await toggle("psp"); // it has a plot: closing and opening it makes nothing
  await page.waitForTimeout(300);
  await toggle("psp");
  await page.waitForTimeout(500);
  check(
    "a figure that has its plot is not made again when it is opened",
    (await requests()).length === 0 && (await bodyOf("psp")) > 0,
  );
  await toggle("sweep");
  await toggle("train");
  await page.waitForTimeout(300);
  await page.locator("#characterisation .ch-run").click();
  await idle();
  check(
    "Run makes the open figures only",
    (await requests()).join("|") === "psp,pulse,fi",
    (await requests()).join("|"),
  );
  check(
    "the closed figures keep the plots they have (they are still right), nothing was asked for them",
    (await bodyOf("sweep")) > 0 && (await bodyOf("train")) > 0,
  );
  await toggle("train");
  await page.waitForTimeout(500);
  check("opening a figure with its plot makes nothing", (await requests()).length === 0);
  await toggle("train"); // closed again: a setting of the train changes while it and the sweep are closed
  await page.waitForTimeout(300);
  await page.locator('#characterisation input[aria-label="Train rate (Hz)"]').evaluate((i) => {
    i.value = "120";
    i.dispatchEvent(new Event("change"));
  });
  await page.waitForTimeout(500);
  check(
    "a setting of closed figures makes nothing and drops their plots, and the sweep goes with the train",
    (await requests()).length === 0 && (await bodyOf("train")) === 0 && (await bodyOf("sweep")) === 0,
  );
  await started(() => toggle("train"));
  check(
    "opening the spike train makes it, for the new rate",
    (await requests()).join("|") === "train" && (await bodyOf("train")) > 0,
  );
  check(
    "it says the new rate",
    (
      await page
        .locator(`${group("train")} .ch-group-body h4`)
        .first()
        .innerText()
    ).includes("120 Hz"),
  );
  check("the sweep, still closed, has nothing", (await bodyOf("sweep")) === 0);
  await started(() => toggle("sweep"));
  check("and the sweep when it is opened", (await requests()).join("|") === "sweep" && (await bodyOf("sweep")) > 0);
  await setting("Train rate (Hz)", "", { settle: true });
  await setting("Pulse current (pA)", "", { settle: true });
  await setting("Largest current (pA)", "", { settle: true });
  requests();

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

  // the run is kept in a file: switching models draws it again at once, without running anything
  await seedModel(server, "ch_a", NEURON);
  await seedModel(server, "ch_b", NEURON.replace("model iaf_psc_delta_example", "model ch_b_neuron"));
  await page.goto(pageUrl(server, "ch_a"));
  await page.locator("#characterisation .ch-run").click();
  await page.waitForFunction(() => window.__charDone(), null, {
    timeout: 90_000,
  });
  const stored = (await api(server, "/api/characterisation/stored", { code: NEURON, options: {} })).data;
  check("the run is stored on the server, for the text and the settings", stored?.verdict === "ok");
  const openModel = async (id) => {
    const file = page.locator(`#models button.label[data-id="${id}"][data-version="1"]`);
    if (!(await file.count())) await page.locator(`#models button.label[data-id="${id}"]:not([data-version])`).click();
    await file.click();
    await page.waitForFunction((i) => document.getElementById("model-id").value === i, id);
  };
  await openModel("ch_b");
  check(
    "switching to a model that was never run runs it by itself (Run becomes Stop)",
    await page
      .waitForFunction(() => document.querySelector("#characterisation .ch-run")?.textContent === "Stop", null, {
        timeout: 5000,
      })
      .then(
        () => true,
        () => false,
      ),
    await status(),
  );
  check(
    "and the charts of the other model are gone: the parts that are not made yet say so",
    (await page.locator("#characterisation .ch-wait").count()) >= 1 || (await status()).includes("f-I curve:"),
  );
  const followed = await page
    .waitForFunction(() => window.__charDone(), null, {
      timeout: 90_000,
    })
    .then(
      () => true,
      () => false,
    );
  check("then the charts of the new model are there, without pressing Run", followed, await status());
  check("they are the ones of that model", (await status()).startsWith("ch_b_neuron:"), await status());
  const began = Date.now();
  await openModel("ch_a");
  const back = await page
    .waitForFunction(
      () =>
        window.__charDone() &&
        document.querySelector("#characterisation .ch-status")?.textContent.includes("stored run"),
      null,
      { timeout: 5000 },
    )
    .then(
      () => true,
      () => false,
    );
  check("coming back draws its charts again from the stored run, without Run", back, `${Date.now() - began} ms`);
  check("it is quick: no simulation", Date.now() - began < 3000, `${Date.now() - began} ms`);
  check("and says it is a stored run", (await status()).includes("stored run"), await status());
  await page.reload();
  check(
    "after a reload the stored run is there too",
    await page
      .waitForFunction(() => window.__charDone(), null, {
        timeout: 8000,
      })
      .then(
        () => true,
        () => false,
      ),
  );

  // the f-I curve takes long: the other figures are shown before it, it grows a point at a time, and Stop ends it
  await page.goto(pageUrl(server)); // nothing drawn on this page: the settings below wait for Run
  await page.waitForSelector("#characterisation .ch-group");
  await setting("Currents", "41");
  await setting("Run of each (ms)", "2000");
  await setting("Sweep rates", "11");
  await setting("Sweep run (ms)", "1000");
  await setDoc(page, NEURON + "# a model nobody has run\n");
  await page.locator("#characterisation .ch-run").click();
  const sweepGrows = await page
    .waitForFunction(
      () => {
        const dots = document.querySelectorAll(
          "#characterisation .ch-group[data-part='sweep'] .ch-group-body circle.ch-dot",
        ).length;
        return (
          dots >= 2 &&
          dots < 11 &&
          document.querySelector("#characterisation .ch-group[data-part='sweep'] .ch-group-body .ch-wait")
        );
      },
      null,
      { timeout: 60_000 },
    )
    .then(
      () => true,
      () => false,
    );
  check("the rate sweep grows a point at a time too", sweepGrows, await status());
  const early = await page
    .waitForFunction(
      () => {
        const first = document.querySelector(
          "#characterisation .ch-group[data-part='psp'] .ch-group-body svg.ch-chart",
        );
        const pulse = document.querySelector(
          "#characterisation .ch-group[data-part='pulse'] .ch-group-body svg.ch-chart",
        );
        const curve = document.querySelector("#characterisation .ch-group[data-part='fi'] .ch-group-body .ch-wait");
        return first && pulse && curve && curve.textContent.includes("Computing:");
      },
      null,
      { timeout: 60_000 },
    )
    .then(
      () => true,
      () => false,
    );
  check("the other figures are drawn while the f-I curve is still being computed", early, await status());
  const grown = await page
    .waitForFunction(
      () =>
        document.querySelectorAll("#characterisation .ch-group[data-part='fi'] .ch-group-body circle.ch-dot").length >=
        3,
      null,
      { timeout: 60_000 },
    )
    .then(
      () => true,
      () => false,
    );
  check("and the curve grows a point at a time", grown, await status());
  check("the status counts the currents", /^f-I curve: \d+ of \d+ currents…$/.test(await status()), await status());
  check("Run is a Stop button meanwhile", (await page.locator("#characterisation .ch-run").innerText()) === "Stop");
  await page.locator("#characterisation .ch-run").click();
  check("Stop stops the run", (await page.locator("#characterisation .ch-run").innerText()) === "Run");
  check("and says so", (await status()) === "Stopped.", await status());
  check(
    "the figures that were made stay, the curve says how far it got",
    (await page.locator("#characterisation .ch-group[data-part='psp'] .ch-group-body svg.ch-chart").count()) >= 1 &&
      (await page.locator("#characterisation .ch-group[data-part='fi'] .ch-group-body").innerText()).includes(
        "Stopped: ",
      ) &&
      (await page.locator("#characterisation .ch-wait").count()) === 0,
  );
  // the server stopped the worker too: the next run is not queued behind the long curve. A change of a setting makes a run
  // by itself (here a whole run: the figures on the screen are of a run that was stopped), a change while it goes carries on
  // with what is not made yet.
  const nextStart = Date.now();
  await setting("Currents", "3");
  await setting("Run of each (ms)", "100");
  await setting("Sweep rates", "3");
  await setting("Sweep run (ms)", "100");
  const again = await page
    .waitForFunction(() => window.__charDone(), null, { timeout: 60_000 })
    .then(
      () => true,
      () => false,
    );
  check(
    "after Stop the next run starts at once (the server stopped the worker)",
    again && Date.now() - nextStart < 30_000,
    `${Date.now() - nextStart} ms`,
  );

  // a bad setting is refused in the page
  await setting("Time step (ms)", "fast");
  check("a setting that is not a number is named", (await status()) === "Time step must be a number", await status());
  await setting("Time step (ms)", "", { settle: true }); // empty: the default again, a whole run

  // a model with an excitatory and an inhibitory spike port: both have a train, only the excitatory one is swept
  await setting("Currents", "2", { settle: true });
  await setting("Run of each (ms)", "50", { settle: true });
  await setting("Sweep rates", "3", { settle: true });
  await setting("Sweep run (ms)", "200", { settle: true });
  await setDoc(page, TWO_PORTS);
  await page.locator("#characterisation .ch-run").click();
  await page.waitForFunction(() => window.__charDone(), null, { timeout: 90_000 });
  const headings = (part) =>
    page.locator(`#characterisation .ch-group[data-part='${part}'] .ch-group-body h4`).allTextContents();
  check(
    "the spike train has a run for each port, the inhibitory one named as such",
    /^exc_spikes · 200 Hz · weight [\d.e+-]+\|inh_spikes · inhibitory · 200 Hz · weight [\d.e+-]+$/.test(
      (await headings("train")).join("|"),
    ),
    (await headings("train")).join(" | "),
  );
  check(
    "the rate sweep has the excitatory port only",
    (await headings("sweep")).length === 1 && (await headings("sweep"))[0].startsWith("exc_spikes"),
    (await headings("sweep")).join(" | "),
  );
  check(
    "and a note says that the inhibitory port was left out",
    (await page.locator("#characterisation .ch-notes").innerText()).includes(
      "The inhibitory port inh_spikes is not in the rate sweep",
    ),
    await page.locator("#characterisation .ch-notes").innerText(),
  );

  // the plot groups: one for each figure, each with the settings of that figure, each can be closed
  const labelsIn = (part) =>
    page
      .locator(`#characterisation .ch-group[data-part='${part}'] input`)
      .evaluateAll((is) => is.map((i) => i.getAttribute("aria-label")));
  check(
    "each figure is a group with its own settings: the synaptic response, the spike train, the rate sweep",
    (await labelsIn("psp")).join("|") === "Spike weight" &&
      (await labelsIn("train")).join("|") === "Train rate (Hz)|Train weight|Train run (ms)|Train seed" &&
      (await labelsIn("sweep")).join("|") === "Sweep rates|Sweep top rate (Hz)|Sweep run (ms)",
    [await labelsIn("psp"), await labelsIn("train"), await labelsIn("sweep")].join(" / "),
  );
  check(
    "the pulse response and the f-I curve too",
    (await labelsIn("pulse")).join("|") === "Pulse current (pA)|Pulse start (ms)|Pulse stop (ms)|Pulse run (ms)" &&
      (await labelsIn("fi")).join("|") ===
        "Largest current (pA)|Currents|Run of each (ms)|Fine below|Fine above|Fine step (pA)",
    [await labelsIn("pulse"), await labelsIn("fi")].join(" / "),
  );
  check(
    "and what is for every figure, the time step, is the only setting outside the groups",
    (
      await page
        .locator(
          "#characterisation .ch-body > details.ch-settings input, #characterisation > details.ch-settings input",
        )
        .evaluateAll((is) => is.map((i) => i.getAttribute("aria-label")))
    ).join("|") === "Time step (ms)",
  );
  const groupOpen = (part) => page.locator(`#characterisation .ch-group[data-part='${part}']`).evaluate((d) => d.open);
  const closed = () => page.evaluate(() => localStorage.getItem("nestml-codium-characterisation-closed"));
  check(
    "all the groups are open at first",
    (await groupOpen("psp")) && (await groupOpen("fi")) && (await closed()) === null,
  );
  await page.locator("#characterisation .ch-group[data-part='fi'] > summary").click();
  check(
    "a click on the title of a group closes it: its figures and its settings are hidden",
    !(await groupOpen("fi")) &&
      !(await page.locator("#characterisation .ch-group[data-part='fi'] .ch-group-body").isVisible()) &&
      (await groupOpen("psp")) &&
      (await page.locator("#characterisation .ch-group[data-part='psp'] .ch-group-body").isVisible()),
  );
  check("and is remembered by name", (await closed()) === '["fi"]', await closed());
  await page.locator("#characterisation .ch-group[data-part='pulse'] > summary").click();
  // `toggle` comes a moment after the click: wait for what it writes before the page goes
  await page.waitForFunction(() => localStorage.getItem("nestml-codium-characterisation-closed")?.includes("pulse"));
  await page.reload();
  await page.waitForSelector("#characterisation .ch-group");
  check(
    "the closed groups stay closed after a reload, the others open",
    !(await groupOpen("fi")) && !(await groupOpen("pulse")) && (await groupOpen("psp")) && (await groupOpen("sweep")),
  );
  await page.locator("#characterisation .ch-group[data-part='fi'] > summary").click();
  await page.locator("#characterisation .ch-group[data-part='pulse'] > summary").click();
  await page.waitForFunction(() => localStorage.getItem("nestml-codium-characterisation-closed") === null);
  check(
    "opening them again forgets them",
    (await groupOpen("fi")) && (await groupOpen("pulse")) && (await closed()) === null,
  );

  // closed before the first run: those figures are not made, and are made when they are opened
  await page.goto(pageUrl(server));
  await page.waitForSelector("#characterisation .ch-group");
  await setDoc(page, NEURON + "# the sweep and the f-I curve are closed\n");
  await toggle("sweep");
  await toggle("fi");
  requests();
  await page.locator("#characterisation .ch-run").click();
  await idle();
  check("the first run makes only the figures that are open", (await requests()).join("|") === "psp,train,pulse");
  check(
    "the closed figures are empty",
    (await bodyOf("sweep")) === 0 && (await bodyOf("fi")) === 0 && (await bodyOf("pulse")) > 0,
  );
  await started(() => toggle("fi"));
  check(
    "opening the f-I curve makes it, and it alone",
    (await requests()).join("|") === "fi" && (await bodyOf("fi")) > 0,
  );
  await started(() => toggle("sweep"));
  check("and the sweep", (await requests()).join("|") === "sweep" && (await bodyOf("sweep")) > 0);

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
