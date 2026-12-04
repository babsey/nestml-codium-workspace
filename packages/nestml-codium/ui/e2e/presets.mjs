// The presets of the Parameters tab: Save… keeps the values of the parameters under a name beside the model, choosing one
// writes them into the text as one edit, and Delete moves it to the trash.
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { check, docText, pageUrl, seedModel, trackProblems } from "./lib.mjs";

const MODEL =
  "model preset_demo:\n    state:\n        V_m mV = -70 mV\n    parameters:\n" +
  "        tau_m ms = 10 ms  # membrane\n        C_m pF = 250 pF\n        I_e pA = 0 pA\n" +
  "    equations:\n        V_m' = -V_m / tau_m + I_e / C_m\n    update:\n        integrate_odes()\n"; // it can be run

export async function presets({ browser, server }) {
  console.log("\n== Parameter presets");
  await seedModel(server, "preset_demo", MODEL);
  const page = await browser.newPage({ viewport: { width: 1300, height: 800 } });
  const problems = trackProblems(page);
  let answer = "";
  page.on("dialog", (d) => (d.type() === "prompt" ? d.accept(answer) : d.accept()));
  await page.goto(pageUrl(server, "preset_demo"));
  await page.waitForFunction(() => document.querySelector("#status")?.dataset.model?.startsWith("preset_demo"));
  await page.locator("#tab-parameters").click();
  const pick = page.locator("#preset-bar select");
  const button = (name) =>
    name === "Delete"
      ? page.locator("#preset-bar button[aria-label='Delete preset']")
      : page.locator("#preset-bar button", { hasText: name });
  const options = () => pick.locator("option").allTextContents();
  const tau = page.locator("#parameters input[type=number][aria-label='tau_m']");
  const status = () => page.locator("#status").innerText();
  const said = (start) =>
    page.waitForFunction((s) => document.querySelector("#status")?.textContent?.startsWith(s), start, {
      timeout: 15_000,
    });

  check(
    "the presets bar is at the top of the Parameters tab, with a dropdown, Save and Delete",
    (await page.locator("#panel-parameters > :first-child").getAttribute("id")) === "preset-bar" &&
      (await options()).join() === "No presets yet" &&
      (await pick.isDisabled()) &&
      (await button("Delete").isDisabled()),
    (await options()).join(),
  );

  answer = "default values";
  await button("Save").click();
  await said("preset default values saved");
  const file = path.join(server.dirs.workspace, "preset_demo", "presets", "default values.json");
  const kept = JSON.parse(await readFile(file, "utf8"));
  check(
    "Save… asks for a name and keeps the parameters (not the state) in a file beside the model",
    JSON.stringify(kept) === JSON.stringify({ values: { tau_m: "10 ms", C_m: "250 pF", I_e: "0 pA" } }) &&
      (await pick.inputValue()) === "default values",
    JSON.stringify(kept),
  );

  await tau.fill("30");
  await tau.press("Tab");
  answer = "slow";
  await button("Save").click();
  await said("preset slow saved");
  check("a second preset keeps the edited value", (await options()).join() === "Presets…,default values,slow");

  await pick.selectOption("default values");
  await said("preset default values: 3 values");
  check(
    "choosing a preset writes its values into the text, comments kept",
    (await docText(page)).includes("tau_m ms = 10 ms  # membrane") && (await tau.inputValue()) === "10",
    await docText(page),
  );
  await page.locator("#editor .cm-content").click();
  await page.keyboard.press("ControlOrMeta+Z");
  check("and one undo takes it back", (await docText(page)).includes("tau_m ms = 30 ms"), await docText(page));

  if (!(await page.locator("#panel-parameters").isVisible())) await page.locator("#tab-parameters").click();
  await tau.fill("42");
  await tau.press("Tab");
  check("an edit that is no preset shows none", (await pick.inputValue()) === "");

  await pick.selectOption("slow");
  await said("preset slow");
  check("choosing again applies it", (await docText(page)).includes("tau_m ms = 30 ms"));

  await button("Delete").click();
  await said("preset slow deleted");
  const trashed = await readdir(path.join(server.dirs.workspace, ".trash"), { recursive: true });
  check(
    "Delete takes it off the list and moves its file to the trash",
    (await options()).join() === "Presets…,default values" && trashed.some((f) => f.endsWith("slow.json")),
    `${(await options()).join()} | ${trashed.join()}`,
  );

  // the presets are chips in the bar of the Characterisation tab: a click writes the values and makes the figures again
  const chip = (name) => page.locator("#characterisation .ch-bar .preset-chip", { hasText: name });
  answer = "quick";
  await page.locator("#parameters input[type=number][aria-label='tau_m']").fill("5");
  await page.locator("#parameters input[type=number][aria-label='tau_m']").press("Tab");
  await button("Save").click();
  await said("preset quick saved");
  await page.locator("#tab-characterisation").click();
  check(
    "the bar with Run of the Characterisation tab has a chip for each preset, the one of the text pressed",
    (await page.locator("#characterisation .ch-bar .preset-chip").allTextContents()).join() ===
      "default values,quick" && (await chip("quick").getAttribute("aria-pressed")) === "true",
    (await page.locator("#characterisation .ch-bar .preset-chip").allTextContents()).join(),
  );
  const runs = [];
  page.on("request", (r) => r.url().includes("/api/characterisation/stream") && runs.push(r.postData()));
  await chip("default values").click();
  await said("preset default values");
  check(
    "a click on a chip before anything was run writes the values and runs nothing",
    (await docText(page)).includes("tau_m ms = 10 ms") && runs.length === 0,
    `${runs.length}`,
  );
  await page.locator("#characterisation .ch-run").click();
  const done = () =>
    page.waitForFunction(
      () =>
        document.querySelector("#characterisation .ch-run")?.textContent === "Run" &&
        /: [\d.]+ s/.test(document.querySelector("#characterisation .ch-status")?.textContent ?? "") &&
        !document.querySelector("#characterisation .ch-wait"),
      null,
      { timeout: 120_000 },
    );
  await done();
  runs.length = 0;
  await chip("quick").click();
  await page.waitForFunction(() => document.querySelector("#characterisation .ch-run")?.textContent === "Run");
  await page.waitForTimeout(300);
  await done();
  check(
    "once there are figures, a chip writes the values and makes them again for the new text",
    (await docText(page)).includes("tau_m ms = 5 ms") &&
      runs.length >= 1 &&
      runs.at(-1).includes("tau_m ms = 5 ms") &&
      (await chip("quick").getAttribute("aria-pressed")) === "true",
    `${runs.length}`,
  );
  await page.locator("#tab-parameters").click();

  await page.reload();
  await page.waitForFunction(() => document.querySelector("#status")?.dataset.model?.startsWith("preset_demo"));
  if (!(await page.locator("#panel-parameters").isVisible())) await page.locator("#tab-parameters").click();
  await page.waitForFunction(() => document.querySelectorAll("#preset-bar option").length === 3);
  check("the presets are there after a reload", (await options()).join().includes("default values"));

  await page.locator("#new").click();
  await page.waitForFunction(() =>
    document.querySelector("#preset-bar select")?.textContent?.includes("save the model"),
  );
  check(
    "a new model that is not saved has none",
    (await pick.isDisabled()) && (await button("Save").isDisabled()),
    (await options()).join(),
  );
  check("no console errors or failed requests", problems.length === 0, problems.join("; "));
  await page.close();
}
