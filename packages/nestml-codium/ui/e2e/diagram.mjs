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
  const titles = () => page.locator("#diagram .dg-node .dg-title").evaluateAll((els) => els.map((e) => e.textContent));
  const sideWidth = () => page.locator("#findings-panel").evaluate((n) => Math.round(n.getBoundingClientRect().width));

  await page.goto(pageUrl(server, "wf"));
  await page.waitForSelector("#tab-diagram");
  const before = await sideWidth();
  await page.locator("#tab-diagram").click();
  await page.waitForSelector("#diagram .dg-node");
  check("the Diagram tab draws a box per part of the model", (await nodes()) === 9, String(await nodes()));
  const found = await titles();
  check(
    "inputs, equation, update steps, output, state and parameters are there",
    [
      "exc_spikes",
      "V_m' =",
      "integrate_odes()",
      "if V_m >= V_th",
      "emit_spike()",
      "spike",
      "state",
      "parameters",
    ].every((t) => found.includes(t)),
    found.join("|"),
  );
  check("the panel makes room for it", (await sideWidth()) > before + 100, `${before} -> ${await sideWidth()}`);
  check("and arrows join the boxes", (await page.locator("#diagram .dg-edge path").count()) >= 8);
  check(
    "an input that no equation uses gets no arrow",
    (await page.locator("#diagram .dg-label", { hasText: "spikes" }).count()) === 0, // wf's equation does not use exc_spikes
  );
  check(
    "a box has a tooltip with its whole text",
    (await page.locator("#diagram .dg-node title").first().textContent()).length > 0,
  );

  // -- groups: the update block, and an if with its statements -------------------------------------------
  check(
    "the update block is a frame, and so is the if with its statements",
    (await page.locator("#diagram .dg-group").count()) === 2,
  );
  const placeOf = (selector, sizeOf) =>
    page.locator(selector).evaluate((el, sizeOf) => {
      const g = el.closest("g[transform]");
      const m = /translate\(([-\d.e]+) ([-\d.e]+)\)/.exec(g.getAttribute("transform"));
      const r = g.querySelector("rect");
      return {
        x: Number(m[1]),
        y: Number(m[2]),
        w: Number(r.getAttribute("width")),
        h: Number(r.getAttribute("height")),
      };
    }, sizeOf);
  const frame = (id) => placeOf(`#diagram .dg-group[data-id="${id}"] rect`);
  const boxOf = (id) => placeOf(`#diagram .dg-node[data-id="${id}"] rect`);
  const holds = (outer, a) =>
    a.x >= outer.x - 1 &&
    a.y >= outer.y - 1 &&
    a.x + a.w <= outer.x + outer.w + 1 &&
    a.y + a.h <= outer.y + outer.h + 1;
  const updateFrame = await frame("grp:update");
  const ifFrame = await frame("grp:1");
  check(
    "the if and the step before it are inside the update frame",
    holds(updateFrame, ifFrame) && holds(updateFrame, await boxOf("up:0")),
  );
  check(
    "the statements of the if are inside the frame of the if",
    holds(ifFrame, await boxOf("st:1:0")) && holds(ifFrame, await boxOf("emit:1")),
  );
  check("and the equations are outside the frames", !holds(updateFrame, await boxOf("eq:V_m'")));
  check(
    "the update frame has its title",
    (await page.locator('#diagram .dg-group[data-id="grp:update"] .dg-group-title').textContent()) === "update:",
  );
  await page.locator('#diagram .dg-group[data-id="grp:update"] .dg-group-title').click();
  check(
    "a click on the title of a frame goes to the block in the text",
    await page.evaluate(() => document.querySelector(".cm-activeLine")?.textContent.includes("update:")),
  );
  const readable = (selector) =>
    page.locator(selector).evaluate((g) => {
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
      const [hi, lo] = [
        lum(getComputedStyle(g.querySelector("rect")).fill),
        lum(getComputedStyle(g.querySelector(".dg-title")).fill),
      ].sort((a, b) => b - a);
      return (hi + 0.05) / (lo + 0.05);
    });
  check(
    "emit_spike() is readable: its text has enough contrast with its fill",
    (await readable("#diagram .dg-node.emit")) >= 4.5,
    String(await readable("#diagram .dg-node.emit")),
  );

  // -- emit_spike() is linked to the spike output -----------------------------------------------------
  const arrows = await page.locator("#diagram .dg-edge title").allTextContents();
  check(
    "the statements of the if lead to emit_spike(), which leads to the spike output",
    arrows.some((a) => a.startsWith("st:1:0 → emit:1")) && arrows.some((a) => a.startsWith("emit:1 → out")),
    arrows.join("|"),
  );
  check("and the if does not link to the output itself", !arrows.some((a) => a.startsWith("up:1 → out")));

  // -- one box per variable (split) -----------------------------------------------------------------
  await page.locator(".dg-btn", { hasText: "Split" }).click();
  check("Split draws a box per state variable and parameter", (await nodes()) === 13, String(await nodes()));
  check(
    "and the grouped boxes are gone",
    (await page.locator("#diagram .dg-title", { hasText: /^parameters$/ }).count()) === 0 &&
      (await titles()).includes("V_th"),
  );
  check(
    "a variable's box says its value",
    (await page.locator("#diagram .dg-node.params", { hasText: "V_th" }).textContent()).includes("-55 mV"),
  );
  check(
    "the arrows from it reach only what uses it: V_th goes to the threshold check",
    (await page.locator("#diagram .dg-edge title", { hasText: "param:V_th →" }).allTextContents())
      .join()
      .includes("up:1"),
  );
  await page.reload();
  const remembered = await page
    .waitForFunction(() => document.querySelectorAll("#diagram .dg-node").length === 13, null, { timeout: 8000 })
    .then(
      () => true,
      () => false,
    );
  check("the choice is remembered", remembered);
  await page.locator(".dg-btn", { hasText: "Split" }).click();
  await page.waitForFunction(() => document.querySelectorAll("#diagram .dg-node").length === 9);
  check("Split again goes back to the grouped boxes", (await nodes()) === 9);

  // -- a click goes to the line ------------------------------------------------------------------
  await page.locator("#diagram .dg-node.params").click();
  check(
    "a click on a box moves the editor to its block",
    await page.evaluate(() => document.querySelector(".cm-activeLine")?.textContent.includes("parameters")),
    await page.evaluate(() => document.querySelector(".cm-activeLine")?.textContent),
  );
  check("and the focus into the editor", await page.evaluate(() => !!document.activeElement.closest(".cm-editor")));
  await page.locator("#diagram .dg-node.state").focus();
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
    () => [...document.querySelectorAll("#diagram .dg-title")].some((t) => t.textContent === "refr_t = 1"),
    null,
    {
      timeout: 5000,
    },
  );
  check("an edit adds a step to the diagram a moment later", true);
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
  await page.waitForFunction(() => document.querySelector("#diagram .dg-node.kernel") !== null, null, {
    timeout: 5000,
  });
  const kernelTitles = await titles();
  check(
    "a kernel is a box of its own, and so is the inline that convolves with it",
    kernelTitles.includes("kernel K") &&
      kernelTitles.includes("I") &&
      (await page.locator("#diagram .dg-node.kernel").count()) === 1,
    kernelTitles.join("|"),
  );
  const kernelArrows = await page.locator("#diagram .dg-edge title").allTextContents();
  check(
    "joined by an arrow, with the time constant going into the kernel",
    kernelArrows.some((a) => a.startsWith("kernel:K → eq:I")) &&
      kernelArrows.some((a) => a.startsWith("params → kernel:K")),
    kernelArrows.join("|"),
  );
  await setDoc(page, MODEL.replace("V_th mV = -55 mV", "V_th mV = -55 mV\n        V_extra mV = 1 mV"));
  await page.waitForFunction(
    () => document.querySelector("#diagram .dg-node.params")?.textContent.includes("V_extra"),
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
  await page.waitForSelector("#diagram .dg-node.params");
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+Home");
  await page.locator(".dg-btn", { hasText: "Fit" }).click();
  const box = await page.locator("#diagram .dg-node.params rect").boundingBox();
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
  const moved = await page.locator("#diagram .dg-node.params rect").boundingBox();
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
  const target = ".dg-node.state";
  const at = await place(target);
  const rect = await page.locator(`${target} rect`).boundingBox();
  await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width / 2 + 90, rect.y + rect.height / 2 - 60, { steps: 8 });
  await page.mouse.up();
  const after = await place(target);
  check(
    "dragging a box moves it by what the mouse moved",
    Math.abs(after.x - at.x - 90 / k) < 2 && Math.abs(after.y - at.y + 60 / k) < 2,
    `${JSON.stringify(at)} -> ${JSON.stringify(after)}`,
  );
  const viewAfter = await scale();
  check(
    "and not the drawing",
    viewAfter.tx === viewBefore.tx && viewAfter.ty === viewBefore.ty && viewAfter.k === viewBefore.k,
  );
  const pathsAfter = await edgePaths();
  check(
    "its arrows follow it",
    pathsAfter.filter((d, i) => d !== pathsBefore[i]).length >= 2,
    String(pathsAfter.filter((d, i) => d !== pathsBefore[i]).length),
  );
  check("and the other arrows stay", pathsAfter.filter((d, i) => d === pathsBefore[i]).length >= 3);
  check("Reset layout is there now", await page.locator(".dg-btn", { hasText: "Reset layout" }).isVisible());
  await page
    .locator(`${target} rect`)
    .focus()
    .catch(() => {});
  await page.locator(target).focus();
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
  check("with a box for every box of the diagram", (mermaid.match(/^ +n\d+[[(]/gm) ?? []).length === (await nodes()));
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
      return { kind: g.getAttribute("class").replace("dg-node", "").trim(), worst: Math.min(...ratios) };
    });
  });
  const kinds = new Set(contrasts.map((c) => c.kind));
  check(
    "the dark theme draws every kind of box: input, eq, update, emit, output, state, params",
    ["input", "eq", "update", "emit", "output", "state", "params"].every((k) => kinds.has(k)),
    [...kinds].join(","),
  );
  const weak = contrasts.filter((c) => c.worst < 4.5);
  check(
    "and every box's text is readable on its fill (4.5:1)",
    weak.length === 0,
    weak.map((c) => `${c.kind} ${c.worst.toFixed(1)}`).join(", "),
  );
  await dark.close();
}
