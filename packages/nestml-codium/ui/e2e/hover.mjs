// Hover tooltips: a name the model declares (variable, input port, kernel, inline) shows its declaration where it is
// used, a unit says what it measures, and a word that is no unit where no unit can stand says nothing.
import { check, pageUrl, seedModel, trackProblems } from "./lib.mjs";

const MODEL =
  "model hover_demo:\n    state:\n        V_m mV = -70 mV  # membrane potential\n    parameters:\n" +
  "        tau_m ms = 10 ms\n    internals:\n        h real = 0.1\n    input:\n        spikes <- spike\n" +
  "    equations:\n        kernel K_syn = exp(-t / tau_m)  # synaptic kernel\n" +
  "        inline I_syn pA = convolve(K_syn, spikes) * 1 pA\n        V_m' = -V_m / tau_m + I_syn / 1 pF\n" +
  "    update:\n        integrate_odes()\n        w = C\n";

export async function hover({ browser, server }) {
  console.log("\n== Hover tooltips");
  await seedModel(server, "hover_demo", MODEL);
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const problems = trackProblems(page);
  await page.goto(pageUrl(server, "hover_demo"));
  await page.waitForSelector("#editor .cm-line", { timeout: 30_000 });
  // Names are plain text in the line (no span), so the word's place on screen comes from a DOM range.
  const wordPoint = (lineText, word, nth) =>
    page.evaluate(
      ([lineText, word, nth]) => {
        const line = [...document.querySelectorAll("#editor .cm-line")].find((l) => l.textContent.includes(lineText));
        const text = line.textContent;
        let at = -1;
        for (let i = 0; i <= nth; i++) at = text.indexOf(word, at + 1);
        const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
        let offset = 0;
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (at < offset + node.length) {
            const range = document.createRange();
            range.setStart(node, at - offset);
            range.setEnd(node, at - offset + 1);
            const r = range.getBoundingClientRect();
            return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
          }
          offset += node.length;
        }
        return null;
      },
      [lineText, word, nth],
    );
  const tip = async (lineText, word, nth = 0, timeout = 8000) => {
    await page.mouse.move(900, 600);
    await page.waitForSelector(".cm-tooltip-hover", { state: "detached", timeout: 5000 }).catch(() => {});
    const point = await wordPoint(lineText, word, nth);
    await page.mouse.move(point.x, point.y, { steps: 4 });
    try {
      await page.waitForSelector(".cm-tooltip-hover .tip", { timeout });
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
  const port = await tip("inline I_syn", "spikes");
  check("an input port shows its declaration", port === "input: spikes <- spike", JSON.stringify(port));
  const kernel = await tip("inline I_syn", "K_syn");
  check(
    "a kernel shows its declaration and comment",
    kernel === "kernel: K_syn = exp(-t / tau_m)\nsynaptic kernel",
    JSON.stringify(kernel),
  );
  const inline = await tip("V_m' =", "I_syn");
  check(
    "an inline expression shows its declaration",
    inline === "inline: I_syn pA = convolve(K_syn, spikes) * 1 pA",
    JSON.stringify(inline),
  );
  const typeUnit = await tip("tau_m ms = 10 ms", "ms", 0);
  check(
    "a unit as a declaration's type says what it measures",
    typeUnit === "`ms` = 10^-3 s: a unit of time",
    typeUnit,
  );
  const valueUnit = await tip("tau_m ms = 10 ms", "ms", 1);
  check("a unit after a number says the same", valueUnit === "`ms` = 10^-3 s: a unit of time", valueUnit);
  const volt = await tip("V_m mV = -70 mV", "mV", 0);
  check(
    "a prefixed unit says how it relates to its base",
    volt === "`mV` = 10^-3 V: a unit of electrical potential",
    volt,
  );
  // `C` (coulomb) is a unit name, but in `w = C` it can only be a variable
  const notAUnit = await tip("w = C", "C", 0, 2500);
  check("a unit's name in a statement is no unit: no tooltip", notAUnit === null, notAUnit);
  const keyword = await tip("update:", "update");
  check("a keyword still shows the language documentation", /update/.test(keyword ?? ""), keyword);
  check("no console errors or failed requests", problems.length === 0, problems.join("; "));
  await page.close();
}
