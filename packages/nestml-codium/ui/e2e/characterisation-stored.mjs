// closed figures are not made, a changed model, a stored run, switching models.
import { api, check, pageUrl, seedModel, setDoc } from "./lib.mjs";
import { NEURON, SYNAPSE } from "./characterisation-models.mjs";

export async function stored(c) {
  const { server, page, asked, requests, setting, status, show } = c;
  // a figure that is closed is not made, and a figure that is opened and has no plot is
  const group = (part) => `#characterisation .ch-group[data-part='${part}']`;
  const bodyOf = (part) => page.locator(`${group(part)} .ch-group-body`).evaluate((b) => b.childNodes.length);
  const toggle = async (part) => (await show(part), page.locator(`${group(part)} > summary`).click());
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
  await toggle("mix"); // the mix takes the weights of the train too: closed, so that only the train and the sweep are asked
  await page.waitForTimeout(300);
  await page.locator("#characterisation .ch-run").click();
  await idle();
  check(
    "Run makes the open figures of the view that is shown only",
    (await requests()).join("|") === "psp",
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
  await started(() => toggle("mix")); // open again, as it was at the start of the stage
  await idle();
  check("and the mix when it is opened", (await requests()).join("|") === "mix" && (await bodyOf("mix")) > 0);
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
  await c.view("stimuli"); // a run makes the figures of the view that is shown: the others when it is shown
  await c.view("parameters");
  await c.view("synapse");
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

  Object.assign(c, { group, bodyOf, toggle, idle, started });
}
