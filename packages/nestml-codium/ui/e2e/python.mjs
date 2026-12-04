// The Python tab: the code that NESTML generates for the model, in a read-only view in the right panel. It is made when
// the tab is shown, says when the text has changed since, and is made again by Refresh; a model NESTML rejects says why.
import { check, pageUrl, seedBroken, seedModel, trackProblems } from "./lib.mjs";
import { NEURON } from "./characterisation-models.mjs";

export async function pythonTab({ browser, server }) {
  console.log("\n== Python tab");
  await seedModel(server, "python_demo", NEURON);
  await seedBroken(server);
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const problems = trackProblems(page);
  const code = () =>
    page.evaluate(() => [...document.querySelectorAll(".py-code .cm-line")].map((l) => l.textContent).join("\n"));
  const status = () => page.locator("#python .py-status").innerText();
  const settled = () =>
    page.waitForFunction(
      () => !document.querySelector("#python .py-status")?.textContent?.startsWith("Generating"),
      null,
      {
        timeout: 90_000,
      },
    );
  const open = async (id) => {
    await page.goto(pageUrl(server, id));
    await page.waitForFunction((id) => document.querySelector("#status")?.dataset.model?.startsWith(id), id, {
      timeout: 30_000,
    });
  };

  await open("python_demo");
  check("the right activity bar has a Python tab", (await page.locator("#tab-python").getAttribute("title")) !== null);
  await page.locator("#tab-python").click();
  await page.waitForFunction(
    () => document.querySelector(".py-code .cm-content")?.textContent?.includes("class Neuron_"),
    null,
    {
      timeout: 90_000,
    },
  );
  const text = await code();
  check(
    "it shows the Python class that NESTML generated for the model, read-only",
    text.includes("class Neuron_iaf_psc_delta_example") && // (only the lines on the screen are in the page)
      (await page.locator("#python .cm-content").getAttribute("aria-readonly")) === "true",
  );
  check(
    "it says which file it is, and that it was made by NESTML's Python target",
    /^iaf_psc_delta_example\.py · NESTML's Python target, [\d.]+ s/.test(await status()),
    await status(),
  );
  check("the code is highlighted", (await page.locator("#python .py-code .cm-line span").count()) > 20);
  check("and can be copied", !(await page.locator("#python .py-btn", { hasText: "Copy" }).isDisabled()));

  await page.locator("#editor .cm-content").click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type("\n# a change");
  check(
    "an edit does not make it again, it says the code is of the text before",
    (await status()).includes("changed since: Refresh") &&
      (await code()).includes("class Neuron_iaf_psc_delta_example"),
    await status(),
  );
  await page.locator("#python .py-btn", { hasText: "Refresh" }).click();
  check("Refresh is off while it works", await page.locator("#python .py-btn", { hasText: "Refresh" }).isDisabled());
  await settled();
  check(
    "Refresh makes it again for the text in the editor",
    !(await status()).includes("changed since") && (await code()).includes("class Neuron_iaf_psc_delta_example"),
    await status(),
  );

  await open("broken");
  await page.waitForFunction(() => document.querySelector(".py-headline"), null, { timeout: 90_000 });
  const headline = await page.locator("#python .py-headline").innerText();
  check(
    "a model that NESTML rejects has no code and says so",
    /rejects this model/.test(headline) &&
      (await code()) === "" &&
      (await page.locator("#python .py-note").isVisible()),
    headline,
  );
  check("no console errors or failed requests", problems.length === 0, problems.join("; "));
  await page.close();
}
