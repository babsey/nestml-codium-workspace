// The highlighter reads the language spec through the server: a unit the built-in lists lack is coloured.
import { check, pageUrl, seedModel, trackProblems } from "./lib.mjs";

// `uV` and `GHz` are SI units NESTML knows; the highlighter's built-in lists have neither.
const MODEL = "model highlight_demo:\n    state:\n        v uV = 1 uV\n        f GHz = 2 GHz\n        C real = 1.0\n";

export async function highlight({ browser, server }) {
  console.log("\n== Highlighting from the language spec");
  await seedModel(server, "highlight_demo", MODEL);
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const problems = trackProblems(page);
  const vocabulary = page.waitForResponse((r) => r.url().includes("/api/vocabulary"), { timeout: 30_000 });
  await page.goto(pageUrl(server, "highlight_demo"));
  const answer = await vocabulary.then(
    (r) => r.status(),
    () => null,
  );
  check("the page asks the server for the vocabulary", answer === 200, String(answer));
  // a coloured token is a span of its own; plain text (names, a type nobody knows) is not
  const coloured = (text) =>
    page
      .waitForFunction(
        (t) => [...document.querySelectorAll("#editor .cm-line span")].some((s) => s.textContent === t),
        text,
        {
          timeout: 10_000,
        },
      )
      .then(
        () => true,
        () => false,
      );
  check("a unit missing from the built-in list is coloured (uV)", await coloured("uV"));
  check("another one is too (GHz)", await coloured("GHz"));
  const variable = await page.evaluate(() =>
    [...document.querySelectorAll("#editor .cm-line span")].some((s) => s.textContent === "C"),
  );
  check("a variable named like a unit (C) is not coloured as one", variable === false);
  check("no console errors or failed requests", problems.length === 0, problems.join("; "));
  await page.close();
}
