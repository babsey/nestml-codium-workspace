// Hover tooltips: a name declared in state, parameters or internals shows its declaration where it is used.
import { check, pageUrl, seedModel, trackProblems } from "./lib.mjs";

const MODEL =
  "model hover_demo:\n    state:\n        V_m mV = -70 mV  # membrane potential\n    parameters:\n" +
  "        tau_m ms = 10 ms\n    internals:\n        h real = 0.1\n    equations:\n        V_m' = -V_m / tau_m\n" +
  "    update:\n        integrate_odes()\n";

export async function hover({ browser, server }) {
  console.log("\n== Hover tooltips");
  await seedModel(server, "hover_demo", MODEL);
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const problems = trackProblems(page);
  await page.goto(pageUrl(server, "hover_demo"));
  await page.waitForSelector(".cm-line", { timeout: 30_000 });
  // Names are plain text in the line (no span), so the word's place on screen comes from a DOM range.
  const wordPoint = (lineText, word, nth) =>
    page.evaluate(
      ([lineText, word, nth]) => {
        const line = [...document.querySelectorAll(".cm-line")].find((l) => l.textContent.includes(lineText));
        const text = line.textContent;
        let at = -1;
        for (let i = 0; i <= nth; i++) at = text.indexOf(word, at + 1);
        const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
        let offset = 0;
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (at < offset + node.length) {
            const range = document.createRange();
            range.setStart(node, at - offset + 1);
            range.setEnd(node, at - offset + 2);
            const r = range.getBoundingClientRect();
            return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
          }
          offset += node.length;
        }
        return null;
      },
      [lineText, word, nth],
    );
  const tip = async (lineText, word, nth = 0) => {
    await page.mouse.move(900, 600);
    await page.waitForSelector(".cm-tooltip-hover", { state: "detached", timeout: 5000 }).catch(() => {});
    const point = await wordPoint(lineText, word, nth);
    await page.mouse.move(point.x, point.y, { steps: 4 });
    try {
      await page.waitForSelector(".cm-tooltip-hover .tip", { timeout: 8000 });
    } catch {
      return null;
    }
    return page.locator(".cm-tooltip-hover .tip").first().innerText();
  };
  const parameter = await tip("V_m' =", "tau_m");
  check(
    "a parameter used in the equations shows its declaration",
    parameter === "parameters: tau_m ms = 10 ms",
    parameter,
  );
  const state = await tip("V_m' =", "V_m", 1);
  check(
    "a state used in the equations shows its declaration and comment",
    state === "state: V_m mV = -70 mV\nmembrane potential",
    JSON.stringify(state),
  );
  const keyword = await tip("update:", "update");
  check("a keyword still shows the language documentation", /update/.test(keyword ?? ""), keyword);
  check("no console errors or failed requests", problems.length === 0, problems.join("; "));
  await page.close();
}
