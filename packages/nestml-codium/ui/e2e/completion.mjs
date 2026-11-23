// Completion of the model's own names (variables, input ports, kernels, inline expressions): they come first.
import { check, pageUrl, seedModel, trackProblems } from "./lib.mjs";

const MODEL =
  "model completion_demo:\n    state:\n        V_m mV = -70 mV\n    parameters:\n        tau_m ms = 10 ms\n" +
  "        tau_syn ms = 2 ms\n    input:\n        spikes <- spike\n    equations:\n        kernel K_syn = exp(-t / tau_syn)\n" +
  "        V_m' = -V_m / tau_m\n    update:\n        integrate_odes()\n";

export async function completion({ browser, server }) {
  console.log("\n== Completion of the model's variables");
  await seedModel(server, "completion_demo", MODEL);
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const problems = trackProblems(page);
  await page.goto(pageUrl(server, "completion_demo"));
  await page.waitForSelector(".cm-line", { timeout: 30_000 });
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText("    x = ta");
  await page.keyboard.type("u"); // typing (not inserting) is what opens the list
  const opened = await page.waitForSelector(".cm-tooltip-autocomplete li", { timeout: 15_000 }).then(
    () => true,
    () => false,
  );
  check("the completion list opens", opened);
  const labels = opened ? await page.locator(".cm-tooltip-autocomplete .cm-completionLabel").allInnerTexts() : [];
  const details = opened ? await page.locator(".cm-tooltip-autocomplete .cm-completionDetail").allInnerTexts() : [];
  check(
    "both parameters are offered, in the order of the text",
    labels.slice(0, 2).join() === "tau_m,tau_syn",
    labels.join(),
  );
  check("the row says where it is declared", details[0] === "parameters: ms = 10 ms", details.join(" | "));
  // a port and a kernel: another prefix, a new line
  await page.keyboard.press("Escape");
  await page.keyboard.insertText("\n    y = ");
  await page.keyboard.type("K_");
  const kernelRow = await page
    .waitForSelector(".cm-tooltip-autocomplete .cm-completionLabel", { timeout: 15_000 })
    .then(
      (row) => row.innerText(),
      () => null,
    );
  const kernelDetail = await page.locator(".cm-tooltip-autocomplete .cm-completionDetail").first().innerText();
  check(
    "a kernel is offered with its definition",
    kernelRow === "K_syn" && kernelDetail === "kernel: = exp(-t / tau_syn)",
    `${kernelRow} ${kernelDetail}`,
  );
  await page.keyboard.press("Escape");
  await page.keyboard.insertText("\n    z = ");
  await page.keyboard.type("sp");
  const portDetail = await page
    .waitForSelector(".cm-tooltip-autocomplete .cm-completionDetail", { timeout: 15_000 })
    .then(
      (d) => d.innerText(),
      () => null,
    );
  const portLabel = await page.locator(".cm-tooltip-autocomplete .cm-completionLabel").first().innerText();
  check(
    "an input port is offered with its signal",
    portLabel === "spikes" && portDetail === "input: <- spike",
    `${portLabel} ${portDetail}`,
  );
  check("no console errors or failed requests", problems.length === 0, problems.join("; "));
  await page.close();
}
