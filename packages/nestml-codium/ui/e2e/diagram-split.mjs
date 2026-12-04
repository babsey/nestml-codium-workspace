// one box per variable, a click goes to the line, the diagram follows the text, colours.
import { check, setDoc } from "./lib.mjs";
import { MODEL } from "./diagram-model.mjs";

export async function split(c) {
  const { page, nodes, edgeTexts } = c;
  // -- one box per variable (split) -----------------------------------------------------------------
  await page.locator(".dg-btn", { hasText: "Split" }).click();
  check("Split draws a box per state variable and parameter", (await nodes()) === 10, String(await nodes()));
  check(
    "and the grouped blocks are gone",
    (await page.locator("#diagram .dg-block-title", { hasText: /^(parameters|state):$/ }).count()) === 0 &&
      (await page.locator("#diagram .dg-node.params .dg-code").allTextContents()).includes("V_th mV = -55 mV"), // in code style
  );
  check(
    "a variable's box says its value",
    (await page.locator("#diagram .dg-node.params", { hasText: "V_th" }).textContent()).includes("-55 mV"),
  );
  check(
    "the arrows from it reach only what uses it: V_th goes to the threshold check",
    (await edgeTexts())
      .filter((a) => a.startsWith("param:V_th →"))
      .join()
      .includes("up:1"),
  );
  await page.reload();
  const remembered = await page
    .waitForFunction(() => document.querySelectorAll("#diagram .dg-node").length === 10, null, { timeout: 8000 })
    .then(
      () => true,
      () => false,
    );
  check("the choice is remembered", remembered);
  await page.locator(".dg-btn", { hasText: "Split" }).click();
  await page.waitForFunction(() => document.querySelectorAll("#diagram .dg-node").length === 6);
  check("Split again goes back to the grouped boxes", (await nodes()) === 6);

  // -- a click goes to the line ------------------------------------------------------------------
  await page.locator("#diagram .dg-node.block.params-block .dg-block-title").click();
  check(
    "a click on the title of a block moves the editor to its block",
    await page.evaluate(() => document.querySelector(".cm-activeLine")?.textContent.includes("parameters")),
    await page.evaluate(() => document.querySelector(".cm-activeLine")?.textContent),
  );
  check("and the focus into the editor", await page.evaluate(() => !!document.activeElement.closest(".cm-editor")));
  await page.locator("#diagram .dg-node.block.state-block .dg-block-title").focus();
  await page.keyboard.press("Enter");
  check(
    "Enter does the same from the keyboard",
    await page.evaluate(() => document.querySelector(".cm-activeLine")?.textContent.includes("state")),
  );

  // -- it follows the text -----------------------------------------------------------------------
  await page.locator("#tab-diagram").click(); // closes the panel
  await page.locator("#tab-diagram").click(); // and opens it again
  await page.locator("#editor .cm-content").click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText("        refr_t = 1\n");
  await page.waitForFunction(
    () => [...document.querySelectorAll("#diagram .dg-row-text")].some((t) => t.textContent === "refr_t = 1"),
    null,
    {
      timeout: 5000,
    },
  );
  check("an edit adds a row to the update block a moment later", true);
  await setDoc(page, "model empty:\n");
  await page.waitForFunction(() => !document.querySelector("#diagram .dg-node"), null, { timeout: 5000 });
  check(
    "a model without blocks says there is nothing to draw",
    (await page.locator(".dg-note").innerText()).includes("Nothing to draw"),
  );
  await setDoc(
    page,
    "model k:\n    parameters:\n        tau ms = 2 ms\n    input:\n        s <- spike\n    equations:\n        kernel K = exp(-t / tau)\n        inline I pA = convolve(K, s)\n",
  );
  await page.waitForFunction(() => document.querySelector("#diagram .dg-node.block.equations") !== null, null, {
    timeout: 5000,
  });
  check(
    "the equations are one block, a row for the kernel and one for the inline",
    (await page.locator("#diagram .dg-node.block.equations .dg-row").count()) === 2 &&
      (await page.locator("#diagram .dg-node.kernel").count()) === 0,
  );
  await page.locator(".dg-btn", { hasText: "Split" }).click();
  await page.waitForFunction(() => document.querySelector("#diagram .dg-node.kernel") !== null, null, {
    timeout: 5000,
  });
  const kernelTitles = await page.locator("#diagram .dg-node .dg-code").allTextContents(); // code-style boxes
  check(
    "a kernel is a box of its own, and so is the inline that convolves with it",
    kernelTitles.includes("kernel K = exp(-t / tau)") &&
      kernelTitles.includes("inline I pA = convolve(K, s)") &&
      (await page.locator("#diagram .dg-node.kernel").count()) === 1,
    kernelTitles.join("|"),
  );
  const kernelArrows = await edgeTexts();
  check(
    "joined by an arrow, with the time constant going into the kernel",
    kernelArrows.some((a) => a.startsWith("kernel:K → eq:I")) &&
      kernelArrows.some((a) => a.startsWith("param:tau → kernel:K")),
    kernelArrows.join("|"),
  );
  await page.locator(".dg-btn", { hasText: "Split" }).click(); // back to the blocks

  // -- the update block and a handler have colours of their own -----------------------------------------------
  await setDoc(
    page,
    "model h:\n    state:\n        a real = 0\n    input:\n        s <- spike\n    output:\n        spike\n    update:\n        a += 1\n    onCondition(a > 1):\n        emit_spike()\n",
  );
  await page.waitForFunction(() => document.querySelectorAll("#diagram .dg-node.block.handler").length === 1, null, {
    timeout: 5000,
  });
  const fillOf = (selector) => page.locator(selector).evaluate((el) => getComputedStyle(el).fill);
  const updateFill = await fillOf("#diagram .dg-node.block.update .dg-block-frame");
  const handlerFill = await fillOf("#diagram .dg-node.block.handler .dg-block-frame");
  const inputFill = await fillOf("#diagram .dg-node.block.input-block .dg-block-frame");
  check(
    "the update block and an onCondition block have colours of their own, and neither is the colour of an input",
    updateFill !== handlerFill && updateFill !== inputFill && handlerFill !== inputFill,
    `${updateFill} / ${handlerFill} / ${inputFill}`,
  );
  await setDoc(page, MODEL.replace("V_th mV = -55 mV", "V_th mV = -55 mV\n        V_extra mV = 1 mV"));
  await page.waitForFunction(
    () => document.querySelector("#diagram .dg-node.block.params-block")?.textContent.includes("V_extra"),
    null,
    { timeout: 5000 },
  );
  check("a changed text redraws it a moment later", true);
}
