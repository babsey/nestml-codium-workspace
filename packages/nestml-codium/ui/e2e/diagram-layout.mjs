// top-down or left-right, Mermaid, the open tab is remembered.
import { check } from "./lib.mjs";

export async function layout(c) {
  const { page, problems, nodes, sideWidth, before } = c;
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
}
