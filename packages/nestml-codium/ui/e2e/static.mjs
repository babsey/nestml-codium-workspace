// Static files: the browser must ask again for the bundle (so a rebuild is never hidden), and gets a 304 if unchanged.
import { check, pageUrl, trackProblems } from "./lib.mjs";

export async function staticFiles({ browser, server }) {
  console.log("\n== Static files and the browser cache");
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const problems = trackProblems(page);
  const seen = [];
  page.on("response", (r) => r.url().endsWith("/app.js") && seen.push(r));
  await page.goto(pageUrl(server));
  await page.waitForSelector("#editor .cm-line", { timeout: 30_000 });
  check("the bundle was served", seen.length === 1 && seen[0].status() === 200, `${seen.length} answers`);
  const headers = seen[0] ? await seen[0].allHeaders() : {};
  check("it says no-cache", headers["cache-control"] === "no-cache", JSON.stringify(headers["cache-control"]));
  check("it has validators", Boolean(headers.etag && headers["last-modified"]), JSON.stringify(Object.keys(headers)));
  seen.length = 0;
  await page.reload();
  await page.waitForSelector("#editor .cm-line", { timeout: 30_000 });
  check(
    "a reload asks again and is told it is unchanged (304)",
    seen.length === 1 && seen[0].status() === 304,
    seen.map((r) => r.status()).join(),
  );
  check("no console errors or failed requests", problems.length === 0, problems.join("; "));
  await page.close();
}
