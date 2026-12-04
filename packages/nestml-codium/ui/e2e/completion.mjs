// Completion: the model's own names come first, and what is offered fits the place (units after a number, block names
// where a block can start, nothing where a new name is typed).
import { check, pageUrl, seedModel, sleep, trackProblems } from "./lib.mjs";

const MODEL =
  "model completion_demo:\n    state:\n        V_m mV = -70 mV\n    parameters:\n        tau_m ms = 10 ms\n" +
  "        tau_syn ms = 2 ms\n    input:\n        spikes <- spike\n    equations:\n        kernel K_syn = exp(-t / tau_syn)\n" +
  "        V_m' = -V_m / tau_m\n    update:\n        integrate_odes()\n";

export async function completion({ browser, server }) {
  console.log("\n== Completion of the model's variables, and in context");
  await seedModel(server, "completion_demo", MODEL);
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const problems = trackProblems(page);
  await page.goto(pageUrl(server, "completion_demo"));
  await page.waitForSelector("#editor .cm-line", { timeout: 30_000 });
  await page.locator("#editor .cm-content").click();
  await page.keyboard.press("ControlOrMeta+End");

  const rows = (what) => page.locator(`.cm-tooltip-autocomplete .cm-completion${what}`).allInnerTexts();
  const popupOpen = (timeout) =>
    page.waitForSelector(".cm-tooltip-autocomplete li", { timeout }).then(
      () => true,
      () => false,
    );
  /** The labels once the list has stopped changing (each key asks the server again), or null if none opens. */
  async function settled(timeout = 8000) {
    if (!(await popupOpen(timeout))) return null;
    let previous = null;
    for (let i = 0; i < 25; i++) {
      const now = (await rows("Label")).join("\n");
      if (now === previous) return now.split("\n");
      previous = now;
      await sleep(150);
    }
    return previous.split("\n");
  }
  async function close() {
    await page.keyboard.press("Escape");
    await page.waitForSelector(".cm-tooltip-autocomplete", { state: "detached", timeout: 3000 }).catch(() => {});
  }
  /** Put `text` in the document (inserted, so nothing opens), type `typed` (typing is what opens the list), read it. */
  async function list(text, typed, timeout) {
    if (text) await page.keyboard.insertText(text);
    await page.keyboard.type(typed);
    const labels = await settled(timeout);
    const details = labels ? await rows("Detail") : [];
    await close();
    return { labels, details };
  }

  // -- the model's own names ---------------------------------------------------------------------------
  const params = await list("        x = ", "ta");
  check("the completion list opens", params.labels !== null);
  check(
    "both parameters are offered, in the order of the text",
    params.labels?.slice(0, 2).join() === "tau_m,tau_syn",
    params.labels?.join(),
  );
  check(
    "the row says where it is declared",
    params.details[0] === "parameters: ms = 10 ms",
    params.details.join(" | "),
  );
  const kernel = await list("\n        y = ", "K_");
  check(
    "a kernel is offered with its definition",
    kernel.labels?.join() === "K_syn" && kernel.details[0] === "kernel: = exp(-t / tau_syn)",
    `${kernel.labels} ${kernel.details}`,
  );
  const port = await list("\n        z = ", "sp");
  check(
    "an input port is offered with its signal, and not the keyword `spike`",
    port.labels?.join() === "spikes" && port.details[0] === "input: <- spike",
    `${port.labels} ${port.details}`,
  );

  // -- what fits the place -----------------------------------------------------------------------------
  const statement = await list("\n        w = ", "V");
  check(
    "in a statement the state V_m is offered but not the unit V",
    statement.labels?.includes("V_m") && !statement.labels.includes("V"),
    statement.labels?.join(),
  );
  const units = await list("\n        v = 3 ", "m");
  check(
    "after a number only units fit (ms, mV), no functions or block names",
    units.labels?.includes("ms") &&
      units.labels.includes("mV") &&
      !["max", "min", "model"].some((l) => units.labels.includes(l)),
    units.labels?.slice(0, 12).join(),
  );
  await page.locator("#editor .cm-line", { hasText: "V_m mV = -70 mV" }).click();
  await page.keyboard.press("End");
  const newName = await list("\n        ", "ta", 2500);
  check("a new name in the state block opens no list", newName.labels === null, newName.labels?.join());
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  const type = await list("", "w m");
  check(
    "after the name the types and units fit (ms, mV), no keywords or functions",
    type.labels?.includes("ms") &&
      type.labels.includes("mV") &&
      !["max", "min", "model"].some((l) => type.labels.includes(l)),
    type.labels?.slice(0, 12).join(),
  );
  await page.keyboard.press("ControlOrMeta+End");
  const block = await list("\n    ", "up");
  check(
    "where a block can start only block names are offered",
    block.labels?.join() === "update",
    block.labels?.join(),
  );

  check("no console errors or failed requests", problems.length === 0, problems.join("; "));
  await page.close();
}
