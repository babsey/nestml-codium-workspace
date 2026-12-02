// The Diagram tab of the right panel: the workflow of the model, built from its text.
import { api, appendToDoc, check, docText, pageUrl, setDoc, trackProblems } from "./lib.mjs";

const MODEL = `model wf:
    state:
        V_m mV = -70 mV
    equations:
        V_m' = -(V_m - E_L) / tau_m + I_e / C_m
    parameters:
        C_m pF = 250 pF
        tau_m ms = 10 ms
        E_L mV = -70 mV
        V_th mV = -55 mV
        I_e pA = 0 pA
    input:
        exc_spikes <- excitatory spike
    output:
        spike
    update:
        integrate_odes()
        if V_m >= V_th:
            V_m = E_L
            emit_spike()
`;

export async function diagram({ browser, server }) {
  console.log("\n== Diagram tab");
  await api(server, "/api/save", { id: "wf", code: MODEL });
  const page = await browser.newPage({ viewport: { width: 1400, height: 800 } });
  const problems = trackProblems(page);
  const nodes = () => page.locator("#diagram .dg-node").count();
  /** The arrows as "from → to: label", read from their data attributes (there are no tooltips). */
  const edgeTexts = () =>
    page.locator("#diagram .dg-edge").evaluateAll((gs) =>
      gs.map((g) => {
        const label = g.querySelector(".dg-label")?.textContent;
        return `${g.dataset.from} → ${g.dataset.to}${label ? `: ${label}` : ""}`;
      }),
    );
  const titles = () => page.locator("#diagram .dg-node .dg-title").evaluateAll((els) => els.map((e) => e.textContent));
  const sideWidth = () => page.locator("#findings-panel").evaluate((n) => Math.round(n.getBoundingClientRect().width));

  await page.goto(pageUrl(server, "wf"));
  await page.waitForSelector("#tab-diagram");
  const before = await sideWidth();
  await page.locator("#tab-diagram").click();
  await page.waitForSelector("#diagram .dg-node");
  check("the Diagram tab draws a box per part of the model", (await nodes()) === 6, String(await nodes()));
  const found = await titles();
  check(
    "the inputs, equations, update, output, state and parameters are blocks",
    (await page.locator("#diagram .dg-block-title").allTextContents()).sort().join("|") ===
      "equations:|input:|output:|parameters:|state:|update:",
    found.join("|"),
  );
  check("the panel makes room for it", (await sideWidth()) > before + 100, `${before} -> ${await sideWidth()}`);
  check("and arrows join the boxes", (await page.locator("#diagram .dg-edge path").count()) >= 8);
  check(
    "an input that no equation uses gets no arrow",
    (await page.locator("#diagram .dg-label", { hasText: "spikes" }).count()) === 0, // wf's equation does not use exc_spikes
  );
  check("there are no tooltips on the diagram", (await page.locator("#diagram title").count()) === 0);

  // -- the update block is one box with a row for each line --------------------------------------------
  check("the update block is one box", (await page.locator("#diagram .dg-node.block.update").count()) === 1);
  const rows = await page
    .locator("#diagram .dg-node.block.update .dg-row .dg-row-text")
    .evaluateAll((els) => els.map((e) => e.textContent));
  check(
    "with a row for each of its lines, in the order of the code",
    rows.join("|") === "integrate_odes()|if V_m >= V_th|V_m = E_L|emit_spike()",
    rows.join("|"),
  );
  const placeOf = (selector) =>
    page.locator(selector).evaluate((el) => {
      const g = el.closest("g[transform]");
      const m = /translate\(([-\d.e]+) ([-\d.e]+)\)/.exec(g.getAttribute("transform"));
      const r = g.querySelector("rect");
      return {
        x: Number(m[1]),
        y: Number(m[2]),
        w: Number(r.getAttribute("width")),
        h: Number(r.getAttribute("height")),
      };
    });
  const rowGeometry = (id) =>
    page.locator(`#diagram .dg-row[data-id="${id}"]`).evaluate((row) => {
      const m = /translate\(([-\d.e]+) ([-\d.e]+)\)/.exec(row.getAttribute("transform"));
      const block = row.closest(".dg-node.block");
      const b = /translate\(([-\d.e]+) ([-\d.e]+)\)/.exec(block.getAttribute("transform"));
      const text = row.querySelector(".dg-row-text");
      return {
        x: Number(b[1]),
        y: Number(b[2]) + Number(m[2]),
        textX: Number(text.getAttribute("x")),
        blockW: Number(block.querySelector("rect").getAttribute("width")),
      };
    });
  const r1 = await rowGeometry("up:1");
  const r2 = await rowGeometry("up:2");
  check("the rows are one under the other", r2.y > r1.y && Math.abs(r2.x - r1.x) < 1);
  check("the lines under an if are moved in", r2.textX > r1.textX, `${r1.textX} < ${r2.textX}`);
  check(
    "the update block has its title",
    (await page.locator(".dg-node.block.update .dg-block-title").textContent()) === "update:",
  );
  await page.locator(".dg-node.block.update .dg-block-title").click();
  check(
    "a click on the title goes to the block in the text",
    await page.evaluate(() => document.querySelector(".cm-activeLine")?.textContent.includes("update:")),
  );
  await page.locator('#diagram .dg-row[data-id="up:3"]').click();
  check(
    "a click on a row goes to that line",
    await page.evaluate(() => document.querySelector(".cm-activeLine")?.textContent.includes("emit_spike()")),
    await page.evaluate(() => document.querySelector(".cm-activeLine")?.textContent),
  );
  await page.locator('#diagram .dg-row[data-id="up:2"]').focus();
  await page.keyboard.press("Enter");
  check(
    "and so does Enter on a focused row",
    await page.evaluate(() => document.querySelector(".cm-activeLine")?.textContent.includes("V_m = E_L")),
  );
  // an arrow ends at the row it is about: the ODE at integrate_odes(), the spike leaves from emit_spike()
  const pathEnd = (title, end) =>
    page
      .locator(`#diagram .dg-edge[data-from="${title.split(" → ")[0]}"][data-to="${title.split(" → ")[1]}"]`)
      .first()
      .locator("path")
      .evaluate((p, end) => {
        const n = p
          .getAttribute("d")
          .match(/-?\d+(?:\.\d+)?/g)
          .map(Number);
        return end === "start" ? { x: n[0], y: n[1] } : { x: n[n.length - 2], y: n[n.length - 1] };
      }, end);
  const row0 = await rowGeometry("up:0");
  const odeEnd = await pathEnd("eq:V_m' → up:0", "end");
  check(
    "the arrow of the ODE ends at the row of integrate_odes(), on the left side of the block",
    Math.abs(odeEnd.y - (row0.y + 12)) < 1 && Math.abs(odeEnd.x - row0.x) < 1,
    JSON.stringify([odeEnd, row0]),
  );
  const row3 = await rowGeometry("up:3");
  const spikeStart = await pathEnd("up:3 → out", "start");
  check(
    "the arrow of the spike starts at the row of emit_spike(), on the right side of the block",
    Math.abs(spikeStart.y - (row3.y + 12)) < 1 && Math.abs(spikeStart.x - (row3.x + row3.blockW)) < 1,
  );
  const readableRow = (id) =>
    page.locator(`#diagram .dg-row[data-id="${id}"]`).evaluate((g) => {
      const lum = (css) => {
        const [r, gr, b] = css
          .match(/[\d.]+/g)
          .slice(0, 3)
          .map((v) => {
            v = Number(v) / 255;
            return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
          });
        return 0.2126 * r + 0.7152 * gr + 0.0722 * b;
      };
      const row = getComputedStyle(g.querySelector("rect")).fill;
      const fill =
        row === "rgba(0, 0, 0, 0)" || row === "transparent"
          ? getComputedStyle(g.closest(".block").querySelector(".dg-block-frame")).fill
          : row;
      const [hi, lo] = [lum(fill), lum(getComputedStyle(g.querySelector(".dg-row-text")).fill)].sort((a, b) => b - a);
      return (hi + 0.05) / (lo + 0.05);
    });
  check(
    "emit_spike() is a row like the others: its text has enough contrast with the block",
    (await readableRow("up:3")) >= 4.5,
    String(await readableRow("up:3")),
  );

  // -- emit_spike() is linked to the spike output -----------------------------------------------------
  const arrows = await edgeTexts();
  check(
    "the emit_spike() row leads to the spike output",
    arrows.some((a) => a.startsWith("up:3 → out: spike")),
    arrows.join("|"),
  );
  check("and the if does not link to the output itself", !arrows.some((a) => a.startsWith("up:1 → out")));
  check(
    "emit_spike() has no colour of its own",
    (await page.locator('#diagram .dg-row[data-id="up:3"] rect').evaluate((r) => getComputedStyle(r).fill)) ===
      (await page.locator('#diagram .dg-row[data-id="up:2"] rect').evaluate((r) => getComputedStyle(r).fill)),
  );
  check(
    "the state and the parameters are blocks with a row for each variable, and arrows end at the rows",
    (await page.locator("#diagram .dg-node.block.state-block .dg-row").count()) === 1 &&
      (await page.locator("#diagram .dg-node.block.params-block .dg-row").count()) === 5 &&
      arrows.some((a) => a.startsWith("param:V_th → up:1")) &&
      arrows.some((a) => a.startsWith("up:0 → state:V_m")),
    arrows.join("|"),
  );

  const leftOf = (sel) =>
    page.locator(sel).evaluate((g) => Number(/translate\(([-\d.e]+)/.exec(g.getAttribute("transform"))[1]));
  check(
    "the parameters and the inputs are in the first column: the same left edge",
    Math.abs(
      (await leftOf("#diagram .dg-node.block.params-block")) - (await leftOf("#diagram .dg-node.block.input-block")),
    ) < 1,
  );
  check(
    "and no other box is left of it",
    (await page
      .locator("#diagram .dg-node:not(.params-block):not(.input-block)")
      .evaluateAll((gs) =>
        Math.min(...gs.map((g) => Number(/translate\(([-\d.e]+)/.exec(g.getAttribute("transform"))[1]))),
      )) > (await leftOf("#diagram .dg-node.block.params-block")),
  );

  // -- Details off: only the names of the inputs, the state and the parameters ----------------------------
  const rowTexts = (block) => page.locator(`#diagram .dg-node.block.${block} .dg-row-text`).allTextContents();
  check(
    "Details are on at first: the parameters show their values",
    (await rowTexts("params-block")).some((t) => t.includes("-55 mV")),
  );
  await page.locator(".dg-btn", { hasText: "Details" }).click();
  check(
    "Details off shows only the names of the inputs, the state and the parameters",
    (await rowTexts("params-block")).join("|") === "C_m|tau_m|E_L|V_th|I_e" &&
      (await rowTexts("state-block")).join("|") === "V_m" &&
      (await rowTexts("input-block")).join("|") === "exc_spikes",
    (await rowTexts("params-block")).join("|"),
  );
  check("and the update block keeps its lines", (await rowTexts("update")).includes("integrate_odes()"));
  await page.reload();
  await page
    .waitForFunction(
      () => document.querySelector("#diagram .dg-node.block.params-block .dg-row-text")?.textContent === "C_m",
      null,
      { timeout: 8000 },
    )
    .catch(() => {});
  check("the choice is remembered", (await rowTexts("params-block")).join("|") === "C_m|tau_m|E_L|V_th|I_e");
  await page.locator(".dg-btn", { hasText: "Details" }).click();
  check(
    "Details on again shows the lines",
    (await rowTexts("params-block")).some((t) => t.includes("-55 mV")),
  );

  // -- hovering lights up the arrows ---------------------------------------------------------------------
  await page.locator('#diagram .dg-row[data-id="up:3"]').hover();
  check(
    "hovering a line lights up the arrow that leaves it",
    (await page.locator("#diagram .dg-edge.out").count()) >= 1 &&
      (await page.locator("#diagram .dg-edge.out").first().getAttribute("data-from")) === "up:3",
  );
  await page.locator("#diagram .dg-node.block.update .dg-block-title").hover();
  check(
    "hovering a block lights up the arrows of all its lines, leaving and entering",
    (await page.locator("#diagram .dg-edge.out").count()) >= 2 &&
      (await page.locator("#diagram .dg-edge.in").count()) >= 1,
  );
  await page.mouse.move(2, 2);
  check(
    "and moving away clears them",
    (await page.locator("#diagram .dg-edge.out, #diagram .dg-edge.in").count()) === 0,
  );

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
  await page.locator(".cm-content").click();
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

  // -- zoom and drag ---------------------------------------------------------------------------
  const scale = () =>
    page.locator("#diagram .dg-world").evaluate((g) => {
      const m = /translate\(([-\d.e]+) ([-\d.e]+)\) scale\(([-\d.e]+)\)/.exec(g.getAttribute("transform"));
      return { tx: Number(m[1]), ty: Number(m[2]), k: Number(m[3]) };
    });
  const stage = await page.locator("#diagram .dg-stage").boundingBox();
  const fitted = await scale();
  check("it opens fitted to the panel", fitted.k > 0.2 && fitted.k <= 1.25, JSON.stringify(fitted));
  await page.mouse.move(stage.x + stage.width / 2, stage.y + stage.height / 2);
  await page.mouse.wheel(0, -300);
  const zoomedIn = await scale();
  check("the wheel zooms in", zoomedIn.k > fitted.k, `${fitted.k} -> ${zoomedIn.k}`);
  await page.mouse.wheel(0, 600);
  check("and out", (await scale()).k < zoomedIn.k);
  await page.locator(".dg-btn", { hasText: "+" }).click();
  const plus = await scale();
  await page.locator('.dg-btn[aria-label^="Zoom out"]').click();
  check("the buttons zoom by steps", plus.k > 0 && (await scale()).k < plus.k);
  await page.locator(".dg-btn", { hasText: "100%" }).click();
  check("100% shows it at full size", Math.abs((await scale()).k - 1) < 0.001);
  check(
    "and Fit is no longer pressed: the view is the user's now",
    (await page.locator(".dg-btn", { hasText: "Fit" }).getAttribute("aria-pressed")) === "false",
  );

  const beforeDrag = await scale();
  const from = { x: stage.x + 40, y: stage.y + stage.height - 40 }; // an empty corner of the stage
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y - 30, { steps: 6 });
  await page.mouse.up();
  const dragged = await scale();
  check(
    "dragging moves the drawing",
    Math.abs(dragged.tx - beforeDrag.tx - 60) < 2 && Math.abs(dragged.ty - beforeDrag.ty + 30) < 2,
    JSON.stringify(dragged),
  );
  check("without changing the zoom", dragged.k === beforeDrag.k);

  // a drag that starts on a box moves the drawing and does not jump to the line; a click still does
  await setDoc(page, MODEL);
  await page.waitForSelector("#diagram .dg-node.block.params-block");
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+Home");
  await page.locator(".dg-btn", { hasText: "Fit" }).click();
  const box = await page.locator("#diagram .dg-node.block.params-block .dg-block-frame").boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 50, box.y + box.height / 2 + 20, { steps: 6 });
  await page.mouse.up();
  check(
    "dragging by a box does not jump to its line",
    await page.evaluate(() => document.querySelector(".cm-activeLine")?.textContent.startsWith("model")),
    await page.evaluate(() => document.querySelector(".cm-activeLine")?.textContent),
  );
  await page.locator(".dg-btn", { hasText: "Fit" }).click(); // the box may be out of sight after the zooming above
  const moved = await page.locator("#diagram .dg-node.block.params-block .dg-block-title").boundingBox();
  await page.mouse.click(moved.x + moved.width / 2, moved.y + moved.height / 2);
  check(
    "a plain click after it still does",
    await page.evaluate(() => document.querySelector(".cm-activeLine")?.textContent.includes("parameters")),
  );

  // the view stays while the text changes, until Fit
  const kept = await scale();
  await appendToDoc(page, "\n");
  await page.waitForTimeout(500);
  check("an edit does not reset the view", Math.abs((await scale()).k - kept.k) < 1e-9);
  await page.locator("#diagram .dg-stage").focus();
  await page.keyboard.press("0");
  check(
    "0 (or Fit) shows the whole drawing again",
    Math.abs((await scale()).k - fitted.k) < 0.05,
    JSON.stringify(await scale()),
  );
  await page
    .locator("#diagram .dg-stage")
    .evaluate((n) => n.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true })));
  check("+ zooms from the keyboard", (await scale()).k > fitted.k);
  await page.locator(".dg-btn", { hasText: "Fit" }).click();
  await page.locator("#diagram .dg-stage").dblclick({ position: { x: 10, y: 10 } });
  check("a double click on the background fits it too", Math.abs((await scale()).k - fitted.k) < 0.05);

  // -- boxes can be dragged ---------------------------------------------------------------------
  await page.locator(".dg-btn", { hasText: "Fit" }).click();
  const place = (sel) =>
    page.locator(sel).evaluate((g) => {
      const m = /translate\(([-\d.e]+) ([-\d.e]+)\)/.exec(g.getAttribute("transform"));
      return { x: Number(m[1]), y: Number(m[2]) };
    });
  const edgePaths = () =>
    page.locator("#diagram .dg-edge path").evaluateAll((ps) => ps.map((p) => p.getAttribute("d")));
  const reset = page.locator(".dg-btn", { hasText: "Reset layout" });
  if (await reset.isVisible()) await reset.click(); // the drag test above already moved a box
  check(
    "Reset layout is hidden until a box has been moved",
    await page.locator(".dg-btn", { hasText: "Reset layout" }).isHidden(),
  );
  const pathsBefore = await edgePaths();
  const k = (await scale()).k;
  const viewBefore = await scale();
  const target = ".dg-node.block.state-block";
  const at = await place(target);
  const rect = await page.locator(`${target} .dg-block-frame`).boundingBox();
  await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width / 2 - 90, rect.y + rect.height / 2, { steps: 8 });
  await page.mouse.up();
  const after = await place(target);
  check(
    "dragging a box moves it by what the mouse moved",
    Math.abs(after.x - at.x + 90 / k) < 2 && Math.abs(after.y - at.y) < 2,
    `${JSON.stringify(at)} -> ${JSON.stringify(after)}`,
  );
  const viewAfter = await scale();
  check(
    "and not the drawing",
    viewAfter.tx === viewBefore.tx && viewAfter.ty === viewBefore.ty && viewAfter.k === viewBefore.k,
    `${JSON.stringify(viewBefore)} -> ${JSON.stringify(viewAfter)}`,
  );
  const pathsAfter = await edgePaths();
  check(
    "its arrows follow it",
    pathsAfter.filter((d, i) => d !== pathsBefore[i]).length >= 2,
    String(pathsAfter.filter((d, i) => d !== pathsBefore[i]).length),
  );
  check("and the other arrows stay", pathsAfter.filter((d, i) => d === pathsBefore[i]).length >= 3);
  check("Reset layout is there now", await page.locator(".dg-btn", { hasText: "Reset layout" }).isVisible());
  await page.locator(`${target} .dg-block-title`).focus(); // a block takes the focus by its title
  await page.keyboard.press("Alt+ArrowRight");
  check(
    "Alt+arrow moves the focused box by a step",
    Math.abs((await place(target)).x - after.x - 16) < 0.01,
    JSON.stringify(await place(target)),
  );
  await page.keyboard.press("Alt+Shift+ArrowDown");
  check("and Shift makes it four times as far", Math.abs((await place(target)).y - after.y - 64) < 0.01);
  await appendToDoc(page, "\n");
  await page.waitForTimeout(500);
  const stays = await place(target);
  check("an edit of the text keeps the box where it was put", Math.abs(stays.x - after.x - 16) < 0.01);
  await page.locator(".dg-btn", { hasText: "Reset layout" }).click();
  const back = await place(target);
  check(
    "Reset layout puts it back",
    Math.abs(back.x - at.x) < 0.01 && Math.abs(back.y - at.y) < 0.01,
    JSON.stringify(back),
  );
  check("and hides the button", await page.locator(".dg-btn", { hasText: "Reset layout" }).isHidden());

  // -- top-down or left-right ------------------------------------------------------------------------
  await page
    .locator(".dg-btn", { hasText: "Reset layout" })
    .click()
    .catch(() => {});
  const positions = () =>
    page.locator("#diagram .dg-node").evaluateAll((gs) =>
      Object.fromEntries(
        gs.map((g) => {
          const m = /translate\(([-\d.e]+) ([-\d.e]+)\)/.exec(g.getAttribute("transform"));
          return [g.dataset.id, { x: Number(m[1]), y: Number(m[2]) }];
        }),
      ),
    );
  const columns = await positions();
  check(
    "Split off: the blocks are in columns, left to right: inputs and parameters, equations, state, update, output",
    columns["blk:input"].x === columns["blk:params"].x &&
      columns["blk:input"].x < columns["blk:equations"].x &&
      columns["blk:equations"].x < columns["blk:state"].x &&
      columns["blk:state"].x < columns["blk:update"].x &&
      columns["blk:update"].x < columns["blk:output"].x,
    JSON.stringify(columns),
  );
  await page.locator(".dg-btn", { hasText: "Split" }).click(); // the layers of the flow, which can turn
  await page.waitForFunction(() => document.querySelectorAll("#diagram .dg-node").length === 10);
  const down = await positions();
  const ids = Object.keys(down);
  const input = ids.find((i) => i.startsWith("in:"));
  const output = ids.find((i) => i === "out");
  check("the flow runs top-down at first: the input is above the output", down[input].y < down[output].y);
  await page.locator(".dg-btn", { hasText: "Left-right" }).click();
  const across = await positions();
  check("Left-right turns it sideways: the input is left of the output", across[input].x < across[output].x);
  check(
    "and the button says it is on",
    (await page.locator(".dg-btn", { hasText: "Left-right" }).getAttribute("aria-pressed")) === "true",
  );
  await page.locator(".dg-btn", { hasText: "Left-right" }).click();
  check(
    "and back",
    Object.keys(await positions()).length === ids.length &&
      (await positions())[input].y < (await positions())[output].y,
  );
  await page.locator(".dg-btn", { hasText: "Split" }).click(); // back to the columns
  await page.waitForFunction(() => document.querySelectorAll("#diagram .dg-node").length === 6);

  // -- Mermaid ---------------------------------------------------------------------------------------
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.locator(".dg-btn", { hasText: "Copy Mermaid" }).click();
  await page.waitForFunction(() => [...document.querySelectorAll(".dg-btn")].some((b) => b.textContent === "Copied"));
  const mermaid = await page.evaluate(() => navigator.clipboard.readText());
  check(
    "Copy Mermaid puts a flowchart on the clipboard",
    mermaid.startsWith("flowchart TB\n") && mermaid.includes("-->"),
    mermaid.slice(0, 60),
  );
  check(
    "with a box for every box of the diagram, and each block as a subgraph with a box for each line",
    (mermaid.match(/^ +n\d+[[(]/gm) ?? []).length === (await nodes()) - 6 &&
      (mermaid.match(/^ +subgraph /gm) ?? []).length === 6 &&
      (mermaid.match(/^ +r\d+_\d+[[(]/gm) ?? []).length === (await page.locator("#diagram .dg-row").count()),
  );
  check(
    "and the button goes back to its name",
    await page
      .waitForFunction(() => [...document.querySelectorAll(".dg-btn")].some((b) => b.textContent === "Copy Mermaid"))
      .then(() => true),
  );

  // -- the choice of tab is remembered, and the others still work -------------------------------------
  await page.reload();
  await page.waitForSelector("#diagram .dg-node");
  check(
    "the Diagram tab is still open after a reload",
    (await page.locator("#tab-diagram").getAttribute("aria-selected")) === "true",
  );
  await page.locator("#tab-findings").click();
  check(
    "Findings still works and the panel narrows again",
    (await sideWidth()) < before + 100,
    String(await sideWidth()),
  );
  check("no console or page errors", problems.length === 0, problems.join("; "));
  await page.close();

  // -- every kind of box is readable in the dark theme too ----------------------------------------------
  const dark = await browser.newPage({ viewport: { width: 1400, height: 800 }, colorScheme: "dark" });
  await dark.goto(pageUrl(server, "wf"));
  await dark.locator("#tab-diagram").click();
  await dark.waitForSelector("#diagram .dg-node");
  const contrasts = await dark.locator("#diagram .dg-node").evaluateAll((gs) => {
    const channel = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const lum = (css) => {
      const [r, g, b] = css
        .match(/[\d.]+/g)
        .slice(0, 3)
        .map(Number)
        .map(channel);
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    return gs.map((g) => {
      const fill = lum(getComputedStyle(g.querySelector("rect")).fill);
      const ratios = [...g.querySelectorAll("text")].map((t) => {
        const [hi, lo] = [fill, lum(getComputedStyle(t).fill)].sort((a, b) => b - a);
        return (hi + 0.05) / (lo + 0.05);
      });
      const classes = g.getAttribute("class").replace("dg-node", "").trim().split(" ");
      return { kind: classes[0] === "block" ? classes[1] : classes[0], worst: Math.min(...ratios) };
    });
  });
  const kinds = new Set(contrasts.map((c) => c.kind));
  check(
    "the dark theme draws every kind of box: the six blocks",
    ["input-block", "output-block", "equations", "update", "state-block", "params-block"].every((k) => kinds.has(k)),
    [...kinds].join(","),
  );
  const weak = contrasts.filter((c) => c.worst < 4.5);
  check(
    "and every box's text is readable on its fill (4.5:1)",
    weak.length === 0,
    weak.map((c) => `${c.kind} ${c.worst.toFixed(1)}`).join(", "),
  );
  const rowContrasts = await dark.locator("#diagram .dg-row").evaluateAll((rows) => {
    const channel = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const lum = (css) => {
      const [r, g, b] = css
        .match(/[\d.]+/g)
        .slice(0, 3)
        .map(Number)
        .map(channel);
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    return rows.map((row) => {
      const own = getComputedStyle(row.querySelector("rect")).fill;
      const clear = own === "rgba(0, 0, 0, 0)" || own === "transparent";
      const fill = clear ? getComputedStyle(row.closest(".block").querySelector(".dg-block-frame")).fill : own;
      const [hi, lo] = [lum(fill), lum(getComputedStyle(row.querySelector(".dg-row-text")).fill)].sort((a, b) => b - a);
      return { kind: row.getAttribute("class").replace("dg-row", "").trim(), ratio: (hi + 0.05) / (lo + 0.05) };
    });
  });
  check(
    "the rows of the blocks are readable in the dark theme: conditions, statements and emit_spike()",
    rowContrasts.length === 13 && rowContrasts.every((r) => r.ratio >= 4.5),
    rowContrasts.map((r) => `${r.kind} ${r.ratio.toFixed(1)}`).join(", "),
  );
  await dark.close();
}
