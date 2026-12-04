// The settings dialog: the button at the right end of the header (its colour is the state), the engine, docs and library
// rows, and the settings for the next start. The server of this scenario has its own settings folder, so a Save never
// touches the real file. No fetch is started: that would ask GitHub.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { check, pageUrl, seedModel, trackProblems } from "./lib.mjs";

export async function setup({ browser, server }) {
  console.log("\n== Settings dialog");
  await seedModel(server, "setup_demo", "model setup_demo:\n    state:\n        V_m mV = -70 mV\n");
  const page = await browser.newPage({ viewport: { width: 1300, height: 800 } });
  const problems = trackProblems(page);
  await page.goto(pageUrl(server, "setup_demo"));
  await page.waitForFunction(() => document.querySelector("#setup")?.dataset.tone, null, { timeout: 60_000 });

  const box = page.locator("#setup-dialog");
  const right = await page.locator("#setup").evaluate((b) => b.getBoundingClientRect().right);
  const header = await page.locator("header.bar").evaluate((h) => h.getBoundingClientRect().right);
  check("the settings button is at the right end of the header", header - right < 30, `${header} - ${right}`);
  check(
    "its colour says the state: the docs are not fetched here, so it is not ok",
    ["warn", "error"].includes(await page.locator("#setup").getAttribute("data-tone")),
  );
  check("and the dialog did not open by itself, NESTML works", !(await box.evaluate((d) => d.open)));

  await page.locator("#setup").click();
  await page.waitForSelector("#setup-rows .setup-row");
  const row = (id) => page.locator(`#setup-rows [data-row='${id}']`);
  check(
    "it opens on a click, at its top, with a row for the engine, the docs, the library and the settings file",
    (await box.evaluate((d) => d.open && d.scrollTop === 0)) &&
      (await page.locator("#setup-rows .setup-row").evaluateAll((rs) => rs.map((r) => r.dataset.row).join("|"))) ===
        "engine|docs|library|files",
  );
  const engine = await row("engine").innerText();
  check(
    "the engine row says the NESTML version, the Python and where that came from",
    /NESTML \d+\.\d+/.test(engine) &&
      /Python: .*\((default|environment)\)/.test(engine) &&
      /Minimum NESTML release: 9\.0/.test(engine),
    engine,
  );
  // (an earlier scenario may have put models in the shared test library, so the state is not assumed)
  check(
    "the docs and the library rows say what there is and have a fetch button each",
    /not fetched|model docs/.test(await row("docs").innerText()) &&
      /empty|neurons|synapses/.test(await row("library").innerText()) &&
      /^Fetch docs( again)?$/.test(await page.locator("button[data-fetch='docs']").innerText()) &&
      /^Fetch library( again)?$/.test(await page.locator("button[data-fetch='library']").innerText()),
  );
  const folder = (id) => row(id).locator("li").first().innerText();
  check(
    "each row names its folder",
    (await folder("docs")).startsWith(`Folder: ${server.dirs.docs}`) &&
      (await folder("library")).startsWith(`Folder: ${server.dirs.library}`),
    `${await folder("docs")} | ${await folder("library")}`,
  );

  const field = (name) => page.locator(`#setup-settings input[name='${name}']`);
  check(
    "the settings are fields with the current values and where each came from",
    (await field("workspace").inputValue()) === server.dirs.workspace &&
      (await page.locator("#setup-settings label").first().innerText()).includes("Port (command line)") &&
      (await field("library_dir").locator("xpath=..").innerText()).includes("(environment)"),
  );

  await page.locator("#setup-settings button[type=submit]").click();
  check(
    "saving with nothing changed says so",
    (await page.locator("#setup-notice").innerText()) === "Nothing changed.",
  );

  const port = await field("port").inputValue();
  await field("port").fill("80");
  await page.locator("#setup-settings button[type=submit]").click();
  check(
    "a port below 1024 is stopped by the field itself: nothing is sent",
    (await field("port").evaluate((i) => i.validity.rangeUnderflow)) &&
      (await page.locator("#setup-notice").innerText()) === "Nothing changed.",
  );
  await field("port").fill(port);
  await field("workspace").fill("/etc");
  await page.locator("#setup-settings button[type=submit]").click();
  await page.waitForFunction(() => document.querySelector("#setup-notice")?.textContent?.startsWith("Not saved"));
  check(
    "a folder outside the home folder is refused",
    (await page.locator("#setup-notice").innerText()).includes("inside your home folder"),
    await page.locator("#setup-notice").innerText(),
  );

  await field("workspace").fill(server.dirs.workspace);
  await field("port").fill("45678");
  await page.locator("#setup-settings button[type=submit]").click();
  await page.waitForFunction(() => document.querySelector("#setup-notice")?.textContent?.startsWith("Saved"));
  const written = JSON.parse(await readFile(path.join(server.dirs.config, "nestml", "settings.json"), "utf8"));
  check(
    "a valid port is saved for the next start, in the settings file of this server only",
    written.port === 45678 && Object.keys(written).join() === "port",
    JSON.stringify(written),
  );
  check(
    "and the dialog says when it applies",
    (await page.locator("#setup-notice").innerText()).includes("next time nestml-codium starts"),
  );

  await page.locator("#setup-recheck").click();
  await page.waitForSelector("#setup-rows .setup-row");
  check(
    "Check again asks the server again, and the settings file is now there",
    (await row("files").innerText()).includes("settings.json") &&
      !(await row("files").innerText()).includes("not there yet"),
    await row("files").innerText(),
  );

  await page.locator("#setup-close").click();
  check("Close closes it", !(await box.evaluate((d) => d.open)));
  await page.locator("#setup").click();
  await page.keyboard.press("Escape");
  check("and so does Escape", !(await box.evaluate((d) => d.open)));
  // the refused folder was a 400 on purpose: the browser logs a failed request as an error
  const unexpected = problems.filter((p) => !p.includes("400 (Bad Request)"));
  check(
    "no console errors or failed requests, but the one that was refused",
    unexpected.length === 0,
    unexpected.join("; "),
  );
  await page.close();
}
