// Stop on the f-I curve, a bad setting, a model with an inhibitory port.
import { check, pageUrl, setDoc } from "./lib.mjs";
import { NEURON, TWO_PORTS } from "./characterisation-models.mjs";

export async function stop(c) {
  const { server, page, setting, status, group } = c;
  // the f-I curve takes long: the other figures are shown before it, it grows a point at a time, and Stop ends it
  await page.goto(pageUrl(server)); // nothing drawn on this page: the settings below wait for Run
  await page.waitForSelector("#characterisation .ch-group:not([hidden])");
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
  // the stimuli are the other view: choosing it while the run goes carries on with what is not made yet, and makes
  // the figures there (the f-I curve is the long one)
  await page.locator("#characterisation .ch-view[data-view='stimuli']").click();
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
  // the fields are number fields: text cannot be typed into one, but a lone "e" is something it cannot read
  const step = page.locator('#characterisation input[aria-label="Time step (ms)"]');
  await step.evaluate((i) => {
    for (let d = i.closest("details"); d; d = d.parentElement?.closest("details")) d.open = true;
  });
  await step.fill("");
  await step.press("e");
  await step.press("Enter");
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
  const mixNote = await page.locator("#characterisation .ch-group[data-part='mix'] .ch-note").first().innerText();
  check(
    "the mix has a train on both ports, the inhibitory one at a share of the excitatory rate, and a trace",
    /exc_spikes: 200 Hz, weight [\d.e+-]+, \d+ spikes; inh_spikes \(inhibitory\): 60 Hz, weight [\d.e+-]+, \d+ spikes/.test(
      mixNote,
    ) && (await page.locator("#characterisation .ch-group[data-part='mix'] svg.ch-chart").count()) >= 1,
    mixNote,
  );
  check(
    "the rate sweep has the excitatory port only",
    (await headings("sweep")).length === 1 && (await headings("sweep"))[0].startsWith("exc_spikes"),
    (await headings("sweep")).join(" | "),
  );
  check(
    "and there is no note about the inhibitory port that was left out",
    !(await page.locator("#characterisation .ch-notes").innerText()).includes("inhibitory port"),
    await page.locator("#characterisation .ch-notes").innerText(),
  );
}
