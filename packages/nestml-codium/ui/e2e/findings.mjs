// The findings panel, the header pill, click-to-select, F8 and the live re-check.
import { check, pageUrl, seedBroken, sleep, trackProblems } from "./lib.mjs";

export async function findings({ browser, server }) {
  console.log("\n== Findings panel");
  await seedBroken(server);
  const page = await browser.newPage({ viewport: { width: 1280, height: 700 } });
  // the blocked request below is deliberate, so its console line is expected
  const problems = trackProblems(page, ["ERR_FAILED"]);
  const pill = () => page.locator("#findings-pill").innerText();
  const state = () => page.locator("#findings-summary").innerText();
  const rows = () => page.locator("#findings li[data-severity] button").count();
  const selection = () =>
    page.evaluate(() => ({
      text: window.getSelection().toString(),
      activeLine: document.querySelector(".cm-activeLine")?.innerText ?? "",
    }));

  await page.goto(pageUrl(server, "broken"));
  await page.waitForSelector("#findings li[data-severity] button", { timeout: 60_000 });
  check("the panel lists both errors after loading", (await rows()) === 2, await pill());
  check("the summary line counts them", (await state()) === "2 errors", await state());
  const source = await page.locator("#findings .source").first().innerText();
  check("each finding shows the line it comes from", source.includes("zzz"), source);
  check(
    "and its position in the top right of the card",
    await page
      .locator("#findings li[data-severity]")
      .first()
      .evaluate((li) => {
        const card = li.getBoundingClientRect();
        const where = li.querySelector(".where").getBoundingClientRect();
        return where.right > card.right - 16 && where.top < card.top + 16;
      }),
  );
  check("with the flagged word marked", (await page.locator("#findings .source mark").first().innerText()) === "zzz");
  check("the header pill summarises them", (await pill()).includes("2 errors"));
  check("the gutter shows a marker", (await page.locator(".cm-lint-marker-error").count()) > 0);

  await page.locator("#findings li[data-severity] button").first().click();
  check("clicking a finding selects the whole word", (await selection()).text === "zzz", (await selection()).text);
  check("and moves focus into the editor", await page.evaluate(() => !!document.activeElement.closest(".cm-editor")));

  await page.locator("#editor .cm-content").click();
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
    await page.evaluate(() => document.activeElement === document.querySelector("#findings li[data-severity] button")),
  );

  // fix the code by typing over the selected word: the editor re-checks by itself
  await page.locator("#findings li[data-severity] button").first().click();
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
  await page.unroute("**/api/check");
  await page.keyboard.type(" ");
  await page.locator("#findings-pill:has-text('No problems')").waitFor({ timeout: 60_000 });
  check("it recovers on the next successful check", true);

  check("no console or page errors", problems.length === 0, problems.join(" ; "));
  await page.close();
}
