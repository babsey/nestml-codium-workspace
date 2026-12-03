// the boxes of the update block, the arrows, Details off, hovering.
import { api, check, pageUrl, trackProblems } from "./lib.mjs";
import { MODEL } from "./diagram-model.mjs";

export async function overview(c) {
  const { browser, server } = c;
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

  Object.assign(c, { page, problems, nodes, edgeTexts, sideWidth, before });
}
