// The page frame: activity bar, resizable panels, the toolbar's version and compare controls.
import { api, appendToDoc, check, docText, pageUrl, trackProblems } from "./lib.mjs";

const V1 = "model beta:\n    state:\n        V_m mV = -70 mV\n";
const V2 = `${V1}    # second\n`;

export async function layout({ browser, server }) {
  console.log("\n== Layout: activity bar, panels, versions, compare");
  await api(server, "/api/save", { id: "beta", code: V1 });
  await api(server, "/api/save", { id: "beta", code: V2, base_version: 1 });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const problems = trackProblems(page);
  await page.goto(pageUrl(server, "beta"));
  await page.waitForFunction(() => document.getElementById("status").textContent === "beta v2");
  const width = (sel) => page.locator(sel).evaluate((n) => Math.round(n.getBoundingClientRect().width));
  const visible = (sel) => page.locator(sel).isVisible();

  // -- activity bar --------------------------------------------------------------------------------
  check("the model explorer is open at first", (await visible("#panel-models")) && !(await visible("#panel-library")));
  await page.locator("#activity-library").click();
  check(
    "the library icon switches the explorer",
    (await visible("#panel-library")) && !(await visible("#panel-models")),
  );
  await page.locator("#activity-library").click();
  check(
    "the icon of the open explorer closes the panel",
    (await width("#left-panel")) === 0 || !(await visible("#left-panel")),
  );
  await page.locator("#activity-models").click();
  check("and another icon opens it again", await visible("#panel-models"));

  // -- resizing ------------------------------------------------------------------------------------
  const bar = await page.locator("#nav-splitter").boundingBox();
  const before = await width("#left-panel");
  await page.mouse.move(bar.x + 3, bar.y + 100);
  await page.mouse.down();
  await page.mouse.move(bar.x + 103, bar.y + 100, { steps: 5 });
  await page.mouse.up();
  const after = await width("#left-panel");
  check("dragging the bar widens the explorer", after > before + 80, `${before} -> ${after}`);
  await page.locator("#splitter").focus();
  const side = await width("#findings-panel");
  await page.keyboard.press("ArrowLeft");
  check("arrow keys resize the findings panel", (await width("#findings-panel")) === side + 16);
  await page.reload();
  await page.waitForSelector("#left-panel");
  check("the width is remembered", Math.abs((await width("#left-panel")) - after) <= 1);
  await page.locator("#nav-splitter").dblclick();
  check("a double click restores the default", (await width("#left-panel")) < after);

  // -- versions and compare -----------------------------------------------------------------------
  await page.goto(pageUrl(server, "beta"));
  await page.waitForFunction(() => !document.getElementById("versions").disabled);
  check("the versions button shows the open version", (await page.locator("#versions .current").innerText()) === "v2");
  await page.locator("#versions").click();
  const items = await page.locator("#menu-versions .menu-item").allInnerTexts();
  check(
    "versions are listed newest first",
    items.join("|").replace(/[✓\n]/g, "") === "v2 (latest)|v1",
    items.join("|"),
  );
  await page.locator('#menu-versions [data-value="1"]').click();
  await page.waitForFunction(() => document.getElementById("status").textContent === "beta v1");
  check("an old version is read-only", (await page.locator("#save").isDisabled()) && (await docText(page)) === V1);
  await page.locator("#edit-old").click();
  check("Edit as new version unlocks it", !(await page.locator("#save").isDisabled()));

  await page.goto(pageUrl(server, "beta"));
  await page.waitForFunction(() => !document.getElementById("compare").disabled);
  check("no change buttons while not comparing", !(await visible("#next-change")));
  await page.locator("#compare").click();
  await page.locator('#menu-compare [data-value="1"]').click();
  await page.waitForSelector(".cm-changedLine");
  check("comparing with v1 marks the changed line", (await page.locator(".cm-changedLine").count()) >= 1);
  check("and shows the change buttons", await visible("#next-change"));
  await page.locator("#compare").click();
  await page.locator('#menu-compare [data-value="saved"]').click();
  await appendToDoc(page, "# unsaved\n");
  await page.waitForSelector(".cm-changedLine");
  check("changes since saved show the unsaved line", (await page.locator(".cm-changedLine").count()) === 1);
  check("undo is available after an edit", !(await page.locator("#undo").isDisabled()));
  await page.locator("#undo").click();
  check("undo takes the edit back", !(await docText(page)).includes("# unsaved"));
  check("no page errors", problems.length === 0, problems.join("; "));
  await page.close();
}
