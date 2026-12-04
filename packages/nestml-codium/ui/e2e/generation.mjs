// The code generation check: "Check generation" asks NESTML (for real) to generate code and the dialog explains it.
import { appendToDoc, check, pageUrl, seedModel, setDoc, sleep, trackProblems } from "./lib.mjs";

const FINE =
  "model fine:\n    state:\n        V_m mV = -70 mV\n    parameters:\n        tau_m ms = 10 ms\n" +
  "    equations:\n        V_m' = -V_m / tau_m\n    update:\n        integrate_odes()\n";
// parses and passes every live check, yet NESTML refuses to generate code: the ODE is mV, not mV / ms
const UNIT_ERROR = FINE.replace("V_m' = -V_m / tau_m", "V_m' = -V_m").replace("model fine", "model unit_error");
// valid for NEST; NESTML's Python target cannot handle synapses of this kind (a limitation of the target)
const SYNAPSE =
  "model my_static_synapse:\n    parameters:\n        w real = 2.0\n    input:\n        pre_spikes <- spike\n" +
  "    output:\n        spike\n    onReceive(pre_spikes):\n        emit_spike(w)\n";

export async function generation({ browser, server }) {
  console.log("\n== Code generation check");
  await seedModel(server, "unit_error", UNIT_ERROR);
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const problems = trackProblems(page, ["ERR_FAILED"]); // the blocked request below is deliberate
  const headline = () => page.locator("#generation-headline").innerText();
  const tone = () => page.locator("#generation-headline").getAttribute("data-tone");
  const dialogOpen = () => page.locator("#generation-dialog").evaluate((d) => d.open);
  const run = async () => {
    await page.locator("#generation").click();
    await page.waitForSelector("#generation-dialog[open]");
  };
  // A wait that times out is reported as a failed check (not an exception that aborts the whole run).
  const waitDone = async (expected) => {
    const reached = await page
      .waitForFunction(
        (tones) => tones.includes(document.getElementById("generation-headline").dataset.tone),
        expected,
        { timeout: 60_000 },
      )
      .then(
        () => true,
        () => false,
      );
    if (!reached) check(`the dialog reaches one of: ${expected.join(", ")}`, false, `still "${await headline()}"`);
    return reached;
  };

  // the button is at the top of the Python panel; what that panel makes by itself is not what is checked here (it is the
  // same generation, and would answer the check from its cache)
  await page.route("**/api/python", (route) => route.abort());
  await page.goto(pageUrl(server, "unit_error"));
  await page.waitForSelector("#findings-pill:has-text('No problems')", { timeout: 60_000 });
  await page.locator("#tab-python").click();
  check(
    "the generation check is a button at the top of the Python panel, not in the header",
    (await page.locator("#python .py-bar #generation").isVisible()) &&
      (await page.locator("header #generation").count()) === 0 &&
      (await page.locator("#generation").innerText()).includes("Check generation"),
  );
  check("the live check calls the unit error model clean (the reason for this check)", true);

  // -- a model NESTML rejects ---------------------------------------------------------------------
  await run();
  check("the dialog opens at once, in a running state", (await tone()) === "running", await headline());
  check("and the button cannot start a second check", await page.locator("#generation").isDisabled());
  await waitDone(["error"]);
  check("NESTML's rejection is reported", (await headline()).includes("rejects this model"), await headline());
  const errorRows = page.locator("#generation-findings button.finding.error");
  check("with exactly one error row", (await errorRows.count()) === 1);
  check(
    "the error is listed first, above NESTML's warnings",
    ((await page.locator("#generation-findings button.finding").first().getAttribute("class")) ?? "").includes("error"),
  );
  check("at the ODE's line and column", (await errorRows.first().locator(".where").innerText()) === "7:9");
  check("explaining the units", (await errorRows.first().locator(".msg").innerText()).includes("inconsistent units"));
  check(
    "and the button is usable again",
    (await page.locator("#generation").getAttribute("aria-label")) === "Check generation" &&
      (await page.locator("#generation").isEnabled()),
  );

  const pill = page.locator("#generation-pill");
  check(
    "the header keeps the verdict in a pill",
    (await pill.isVisible()) && (await pill.innerText()) === "Generation ✖ 1 error",
    await pill.innerText(),
  );
  await errorRows.first().click();
  check("clicking the error closes the dialog", !(await dialogOpen()));
  const selection = await page.evaluate(() => ({
    text: window.getSelection().toString(),
    line: document.querySelector(".cm-activeLine")?.innerText ?? "",
  }));
  check(
    "and selects the offending ODE in the editor",
    selection.text === "V_m'" && selection.line.includes("V_m' = -V_m"),
  );

  // -- fixing it, and the cache --------------------------------------------------------------------
  await setDoc(page, FINE);
  await run();
  await waitDone(["ok"]);
  check("the fixed model is reported as generated", (await headline()).includes("generated code"), await headline());
  check("the pill follows to the new verdict", (await pill.innerText()) === "Generation ✓");
  await page.locator("#generation-close").click();
  await appendToDoc(page, "# edit\n");
  check("editing the text hides the pill, since it described other text", !(await pill.isVisible()));
  await setDoc(page, FINE);
  await run();
  await waitDone(["ok"]);
  check(
    "asking again about the same text is answered from the cache",
    (await page.locator("#generation-explanation").innerText()).includes("from the cache"),
  );
  await page.locator("#generation-close").click();

  // -- NESTML's Python target gives up on a valid synapse: that must not look like an error in the model --
  await setDoc(page, SYNAPSE);
  await run();
  await waitDone(["neutral", "ok"]);
  const synapse = await headline();
  check("a valid synapse is never reported as rejected", !synapse.includes("rejects"), synapse);
  check("an inconclusive result lists no errors", (await tone()) !== "neutral" || (await errorRows.count()) === 0);
  await page.locator("#generation-close").click();

  // -- closing the window while NESTML works: the result still arrives, in the status line -----------
  await setDoc(page, UNIT_ERROR + `# edited ${Date.now()}\n`); // new text: not answered from the cache
  await run();
  await page.locator("#generation-close").click();
  check("closing while it runs leaves the editor usable", !(await dialogOpen()));
  const announced = await page
    .waitForFunction(() => document.getElementById("status").textContent.startsWith("code generation:"), null, {
      timeout: 60_000,
    })
    .then(
      () => true,
      () => false,
    );
  check(
    "the result then appears in the status line",
    announced && (await page.locator("#status").innerText()).includes("rejects"),
    await page.locator("#status").innerText(),
  );
  check("without reopening the dialog", !(await dialogOpen()));
  await appendToDoc(page, "# still editing\n");

  // -- the request fails: said so, and the button recovers -----------------------------------------
  await setDoc(page, UNIT_ERROR + `# again ${Date.now()}\n`);
  await page.route("**/api/generation", (route) => route.abort());
  await run();
  await waitDone(["failed"]);
  check("a failing request is reported as such", (await headline()).includes("could not run"), await headline());
  check("and the button is usable again", !(await page.locator("#generation").isDisabled()));
  await page.unroute("**/api/generation");
  await page.locator("#generation-close").click();
  await sleep(100);

  // -- the environment banner ------------------------------------------------------------------------
  const banner = page.locator("#environment-banner");
  check("a supported NESTML shows no banner", !(await banner.isVisible()));
  const old = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await old.route("**/api/environment", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        ok: true,
        data: { version: "8.2.0", ready: true, problem: null, supported: false, warning: "NESTML 8.2.0 is older" },
      }),
    }),
  );
  await old.goto(pageUrl(server, "unit_error"));
  await old.waitForSelector("#environment-banner:not([hidden])");
  check("an unsupported NESTML is announced", (await old.locator("#environment-banner").innerText()).includes("8.2.0"));
  await old.close();

  check("no console or page errors", problems.length === 0, problems.join(" ; "));
  await page.close();
}
