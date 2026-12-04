// the plot groups: their settings, closing and opening them, closed before the first run.
import { check, pageUrl, setDoc } from "./lib.mjs";
import { NEURON } from "./characterisation-models.mjs";

export async function groups(c) {
  const { server, page, requests, group, bodyOf, toggle, idle, started, show } = c;
  // the plot groups: one for each figure, each with the settings of that figure, each can be closed
  const labelsIn = (part) =>
    page
      .locator(
        `#characterisation .ch-group[data-part='${part}'] input, #characterisation .ch-group[data-part='${part}'] select`,
      )
      .evaluateAll((is) => is.map((i) => i.getAttribute("aria-label")));
  check(
    "each figure is a group with its own settings: the synaptic response, the spike train, the rate sweep",
    (await labelsIn("psp")).join("|") === "Spike weight" &&
      (await labelsIn("train")).join("|") ===
        "Train rate (Hz)|Train weight|Train run (ms)|Train kind|Spikes in a burst|Gap in a burst (ms)|Train seed" &&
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
    "and what is for every figure, the time step and the time limits of a figure and a run, is outside the groups",
    (
      await page
        .locator(
          "#characterisation .ch-body > details.ch-settings input, #characterisation > details.ch-settings input",
        )
        .evaluateAll((is) => is.map((i) => i.getAttribute("aria-label")))
    ).join("|") === "Time limit of a figure (s)|Time limit of a run (s)|Time step (ms)",
  );
  const groupOpen = (part) => page.locator(`#characterisation .ch-group[data-part='${part}']`).evaluate((d) => d.open);
  const closed = () => page.evaluate(() => localStorage.getItem("nestml-codium-characterisation-closed"));
  check(
    "all the groups are open at first",
    (await groupOpen("psp")) && (await groupOpen("fi")) && (await closed()) === null,
  );
  await show("fi");
  await page.locator("#characterisation .ch-group[data-part='fi'] > summary").click();
  check(
    "a click on the title of a group closes it: its figures and its settings are hidden",
    !(await groupOpen("fi")) &&
      !(await page.locator("#characterisation .ch-group[data-part='fi'] .ch-group-body").isVisible()) &&
      (await groupOpen("psp")) &&
      (await show("psp"),
      await page.locator("#characterisation .ch-group[data-part='psp'] .ch-group-body").isVisible()),
  );
  check("and is remembered by name", (await closed()) === '["fi"]', await closed());
  await show("pulse");
  await page.locator("#characterisation .ch-group[data-part='pulse'] > summary").click();
  // `toggle` comes a moment after the click: wait for what it writes before the page goes
  await page.waitForFunction(() => localStorage.getItem("nestml-codium-characterisation-closed")?.includes("pulse"));
  await page.reload();
  await page.waitForSelector("#characterisation .ch-group:not([hidden])");
  check(
    "the closed groups stay closed after a reload, the others open",
    !(await groupOpen("fi")) && !(await groupOpen("pulse")) && (await groupOpen("psp")) && (await groupOpen("sweep")),
  );
  await show("fi");
  await page.locator("#characterisation .ch-group[data-part='fi'] > summary").click();
  await page.locator("#characterisation .ch-group[data-part='pulse'] > summary").click();
  await page.waitForFunction(() => localStorage.getItem("nestml-codium-characterisation-closed") === null);
  check(
    "opening them again forgets them",
    (await groupOpen("fi")) && (await groupOpen("pulse")) && (await closed()) === null,
  );

  // closed before the first run: those figures are not made, and are made when they are opened
  await page.goto(pageUrl(server));
  await page.waitForSelector("#characterisation .ch-group:not([hidden])");
  await setDoc(page, NEURON + "# the sweep and the f-I curve are closed\n");
  await toggle("sweep");
  await toggle("fi");
  requests();
  await page.locator("#characterisation .ch-run").click();
  await idle();
  check(
    "the first run makes only the open figures of the view that is shown",
    (await requests()).join("|") === "pulse,ramp,noise",
  );
  check(
    "the closed figures are empty",
    (await bodyOf("sweep")) === 0 &&
      (await bodyOf("fi")) === 0 &&
      (await bodyOf("pulse")) > 0 &&
      (await bodyOf("psp")) === 0,
  );
  await started(() => toggle("fi"));
  check(
    "opening the f-I curve makes it, and it alone",
    (await requests()).join("|") === "fi" && (await bodyOf("fi")) > 0,
  );
  await show("sweep"); // the synapse view makes its open figures that have no plot (the sweep is closed)
  check("showing the synapse view makes its open figures", (await requests()).join("|") === "psp,train,mix");
  await started(() => toggle("sweep"));
  check(
    "and opening the sweep makes it alone",
    (await requests()).join("|") === "sweep" && (await bodyOf("sweep")) > 0,
  );

  check(
    "it is remembered as the open tab after a reload",
    await (async () => {
      await page.reload();
      await page.waitForSelector("#tab-characterisation");
      return (await page.locator("#tab-characterisation").getAttribute("aria-selected")) === "true";
    })(),
  );
}
