// zoom and drag, dragging the boxes.
import { appendToDoc, check, setDoc } from "./lib.mjs";
import { MODEL } from "./diagram-model.mjs";

/** The box of an element. The diagram is drawn again a moment after the text changes, which takes the element away. */
async function boxOf(locator) {
  for (let i = 0; i < 30; i++) {
    const box = await locator.boundingBox();
    if (box) return box;
    await locator.page().waitForTimeout(100);
  }
  return null;
}

export async function view(c) {
  const { page } = c;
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
  await page.locator("#editor .cm-content").click();
  await page.keyboard.press("ControlOrMeta+Home");
  await page.locator(".dg-btn", { hasText: "Fit" }).click();
  const box = await boxOf(page.locator("#diagram .dg-node.block.params-block .dg-block-frame"));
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
  const moved = await boxOf(page.locator("#diagram .dg-node.block.params-block .dg-block-title"));
  await page.mouse.click(moved.x + moved.width / 2, moved.y + moved.height / 2);
  // the editor moves to the line a moment after the click
  await page
    .waitForFunction(() => document.querySelector(".cm-activeLine")?.textContent.includes("parameters"), null, {
      timeout: 3000,
    })
    .catch(() => {});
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
  const rect = await boxOf(page.locator(`${target} .dg-block-frame`));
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
}
