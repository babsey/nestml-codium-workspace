// The findings panel, the header pill, click-to-select, filters, F8 and the live re-check.
import { check, pageUrl, seedBroken, sleep, trackProblems } from "./lib.mjs";

export async function findings({ browser, server }) {
  console.log("\n== Findings panel");
  await seedBroken(server);
  const page = await browser.newPage({ viewport: { width: 1280, height: 700 } });
  // the blocked request below is deliberate, so its console line is expected
  const problems = trackProblems(page, ["ERR_FAILED"]);
  const pill = () => page.locator("#findings-pill").innerText();
  const state = () => page.locator("#findings-state").innerText();
  const rows = () => page.locator("#findings button.finding").count();
  const selection = () =>
    page.evaluate(() => ({
      text: window.getSelection().toString(),
      activeLine: document.querySelector(".cm-activeLine")?.innerText ?? "",
    }));

  await page.goto(pageUrl(server, "broken"));
  await page.waitForSelector("#findings button.finding", { timeout: 60_000 });
  check("the panel lists both errors after loading", (await rows()) === 2, await pill());
  check("the state says Up to date", (await state()) === "Up to date");
  check("the header pill summarises them", (await pill()).includes("2 errors"));
  check("the gutter shows a marker", (await page.locator(".cm-lint-marker-error").count()) > 0);

  await page.locator("#findings button.finding").first().click();
  check("clicking a finding selects the whole word", (await selection()).text === "zzz", (await selection()).text);
  check("and moves focus into the editor", await page.evaluate(() => !!document.activeElement.closest(".cm-editor")));

  await page.locator('[data-filter="warning"]').click();
  check(
    "the Warnings filter explains that there are none",
    (await page.locator("#findings").innerText()).includes("No warnings"),
  );
  check(
    "and is marked as pressed",
    (await page.locator('[data-filter="warning"]').getAttribute("aria-pressed")) === "true",
  );
  await page.locator('[data-filter="error"]').click();
  check("the Errors filter shows both", (await rows()) === 2);
  await page.locator('[data-filter="all"]').click();

  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+Home");
  check("(the cursor really is at the top before F8)", (await selection()).activeLine.startsWith("model"));
  await page.keyboard.press("F8");
  await sleep(300);
  check(
    "F8 jumps to the line of the first finding",
    (await selection()).activeLine.includes("zzz"),
    (await selection()).activeLine,
  );

  await page.locator("#findings-pill").click();
  check(
    "clicking the header pill focuses the first finding",
    await page.evaluate(() => document.activeElement === document.querySelector("#findings button.finding")),
  );

  // fix the code by typing over the selected word: the editor re-checks by itself
  await page.locator("#findings button.finding").first().click();
  await page.keyboard.type("1 mV");
  await page.locator("#findings-pill:has-text('No problems')").waitFor({ timeout: 60_000 });
  check("typing a fix clears the findings", (await pill()).includes("No problems"));
  check(
    "the panel shows the all-clear message",
    (await page.locator("#findings").innerText()).includes("No problems found"),
  );
  check("the gutter marker is gone", (await page.locator(".cm-lint-marker-error").count()) === 0);

  // the check endpoint disappears: the page must say so rather than claim success
  await page.route("**/api/check", (route) => route.abort());
  await page.keyboard.type(" ");
  await page.locator("#findings-pill:has-text('Check failed')").waitFor({ timeout: 30_000 });
  check(
    "a failing check is shown as failed, not as clean",
    (await state()) === "Check failed" && (await page.locator("#findings").innerText()).includes("could not run"),
  );
  check(
    "and no counts are shown for unchecked code",
    (await page.locator("#findings-summary").innerText()).includes("–"),
  );
  await page.unroute("**/api/check");
  await page.keyboard.type(" ");
  await page.locator("#findings-pill:has-text('No problems')").waitFor({ timeout: 60_000 });
  check("it recovers on the next successful check", true);

  check("no console or page errors", problems.length === 0, problems.join(" ; "));
  await page.close();
}
