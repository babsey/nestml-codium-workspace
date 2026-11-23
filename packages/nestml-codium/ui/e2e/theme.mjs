// Readability in both colour schemes: the caret, tooltips, the completion list and accent-coloured buttons.
import { check, contrast, pageUrl, seedBroken } from "./lib.mjs";

const MIN_TEXT = 4.5; // WCAG AA for normal text
const MIN_CARET = 7; // the caret is a thin line, so ask for more

/** Text colour and the first non-transparent background at or above the element. */
const colours = (page, selector) =>
  page.evaluate((sel) => {
    const element = document.querySelector(sel);
    if (!element) return null;
    let background = getComputedStyle(element).backgroundColor;
    for (let node = element; background === "rgba(0, 0, 0, 0)" && node.parentElement;) {
      node = node.parentElement;
      background = getComputedStyle(node).backgroundColor;
    }
    return { color: getComputedStyle(element).color, background };
  }, selector);

async function expectReadable(page, scheme, name, selector, minimum = MIN_TEXT) {
  const found = await colours(page, selector);
  if (!found) return check(`${scheme}: ${name} is on screen`, false, `no element matches ${selector}`);
  const ratio = contrast(found.color, found.background);
  return check(`${scheme}: ${name} is readable`, ratio >= minimum, `${ratio.toFixed(2)}:1 (needs ${minimum}:1)`);
}

export async function theme({ browser, server }) {
  console.log("\n== Dark and light theme contrast");
  await seedBroken(server);
  for (const scheme of ["dark", "light"]) {
    const page = await browser.newPage({ viewport: { width: 1100, height: 600 }, colorScheme: scheme });
    await page.goto(pageUrl(server, "broken"));
    await page.waitForSelector("#findings button.finding", { timeout: 60_000 });

    await page.locator(".cm-content").click();
    const caret = await page.evaluate(() => {
      const content = document.querySelector(".cm-content");
      return {
        color: getComputedStyle(content).caretColor,
        background: getComputedStyle(document.querySelector(".cm-editor")).backgroundColor,
      };
    });
    check(
      `${scheme}: the text caret is visible`,
      contrast(caret.color, caret.background) >= MIN_CARET,
      `${caret.color} on ${caret.background}: ${contrast(caret.color, caret.background).toFixed(2)}:1`,
    );

    // secondary text: it was grey on grey (4.0:1) in the light theme
    await expectReadable(page, scheme, "the findings panel's state text", "#findings-state");
    await expectReadable(page, scheme, "a finding's position", "#findings button.finding .where");
    await expectReadable(page, scheme, "a finding's code", "#findings button.finding .code");
    await expectReadable(page, scheme, "the line numbers", ".cm-gutters .cm-lineNumbers .cm-gutterElement");
    await expectReadable(page, scheme, "the Save button", "#save");
    await expectReadable(page, scheme, "the active filter tab", '[data-filter="all"]');

    await page.locator(".cm-line", { hasText: "zzz" }).getByText("zzz").first().hover();
    await page.waitForSelector(".cm-tooltip-lint", { timeout: 8000 });
    await expectReadable(page, scheme, "the lint message tooltip", ".cm-tooltip-lint .cm-diagnostic");

    await page.mouse.move(900, 500);
    await page.locator(".cm-line", { hasText: "update:" }).getByText("update").first().hover();
    await page.waitForSelector(".cm-tooltip-hover .tip", { timeout: 8000 });
    await expectReadable(page, scheme, "the hover documentation", ".cm-tooltip-hover .tip");

    await page.mouse.move(900, 500);
    await page.keyboard.press("ControlOrMeta+End");
    // inside the update block, where a statement goes: a long list (at the top of the document only block names fit,
    // which is one selected row, and there would be no unselected row to measure)
    await page.keyboard.insertText("        ");
    await page.keyboard.type("s");
    await page.waitForSelector(".cm-tooltip-autocomplete li:not([aria-selected])", { timeout: 15_000 });
    await expectReadable(
      page,
      scheme,
      "an unselected completion row",
      ".cm-tooltip-autocomplete li:not([aria-selected])",
    );
    await expectReadable(page, scheme, "the selected completion row", ".cm-tooltip-autocomplete li[aria-selected]");

    // the code generation dialog, with an error result (the "broken" model uses an unknown name)
    await page.keyboard.press("Escape");
    await page.locator("#generation").click();
    await page.waitForFunction(() => document.getElementById("generation-headline").dataset.tone === "error", null, {
      timeout: 90_000,
    });
    await expectReadable(page, scheme, "the generation error headline", "#generation-headline");
    await expectReadable(page, scheme, "the generation explanation", "#generation-explanation");
    await expectReadable(page, scheme, "a generation finding", "#generation-findings button.finding .msg");
    await page.close();
  }
}
