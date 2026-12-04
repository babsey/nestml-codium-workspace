// The page frame: activity bar, resizable panels, the toolbar's version and compare controls.
import { api, appendToDoc, check, docText, pageUrl, setDoc, trackProblems } from "./lib.mjs";

const V1 = "model beta:\n    state:\n        V_m mV = -70 mV\n";
const V2 = `${V1}    # second\n`;

export async function layout({ browser, server }) {
  console.log("\n== Layout: activity bar, panels, versions, compare");
  await api(server, "/api/save", { id: "beta", code: V1 });
  await api(server, "/api/save", { id: "beta", code: V2, base_version: 1 });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const problems = trackProblems(page);
  await page.goto(pageUrl(server, "beta"));
  await page.waitForFunction(() => document.getElementById("status").dataset.model === "beta v2");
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
  await page.waitForFunction(() => document.getElementById("status").dataset.model === "beta v1");
  check("an old version is read-only", (await page.locator("#save").isDisabled()) && (await docText(page)) === V1);
  await page.locator("#edit-old").click();
  check(
    "Edit as new version unlocks it: New version is on, Save waits for an edit",
    !(await page.locator("#new-version").isDisabled()) && (await page.locator("#save").isDisabled()),
  );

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
  // -- the tabs of the right panel --------------------------------------------------------------------
  await setDoc(page, "model beta:\n    parameters:\n        tau ms = 10 ms  # time\n        E_th mV = E_L + 5 mV\n");
  check("Findings is the first tab", await visible("#findings"));
  await page.locator("#tab-parameters").click();
  check("the Parameters tab replaces the findings", (await visible("#parameters")) && !(await visible("#findings")));
  check(
    "its heading says what the rows are, not the model name and version",
    (await page.locator("#parameters h3").allTextContents()).join("|") === "Parameters",
  );
  await setDoc(
    page,
    "model beta:\n    state:\n        V_m mV = -70 mV\n    parameters:\n        tau ms = 10 ms  # time\n        E_th mV = E_L + 5 mV\n",
  );
  check(
    "the state is a second section, with its initial values",
    (await page.locator("#parameters h3").allTextContents()).join("|") === "Parameters|State" &&
      (await page.locator('#parameters section:nth-of-type(2) input[type="number"]').inputValue()) === "-70",
  );
  await page.locator('#parameters section:nth-of-type(2) input[type="number"]').fill("-65");
  check(
    "and editing it changes the text of the state line",
    await page.evaluate(() => document.querySelector("#editor .cm-content").textContent.includes("V_m mV = -65 mV")),
  );
  await setDoc(page, "model beta:\n    parameters:\n        tau ms = 10 ms  # time\n        E_th mV = E_L + 5 mV\n");
  const field = page.locator('#parameters input[type="number"]');
  check("a number is a number input, its unit beside it", (await field.inputValue()) === "10");
  check("the unit is shown", (await page.locator("#parameters .unit").first().innerText()) === "ms");
  check("an expression is only shown", (await page.locator("#parameters .value").innerText()) === "E_L + 5 mV");
  await field.fill("20");
  check(
    "typing a number writes it into the editor and keeps unit and comment",
    (await docText(page)).includes("tau ms = 20 ms  # time"),
    await docText(page),
  );
  await page.locator("#tab-findings").click();
  check("Findings comes back", (await visible("#findings")) && !(await visible("#parameters")));
  // -- the icon bar of the right panel: close, open, dock ------------------------------------------
  const sideWidth = () => width("#findings-panel");
  await page.locator("#tab-findings").click();
  check(
    "a click on the open tab closes the panel to its bar",
    (await sideWidth()) <= 40 && !(await visible("#findings")),
  );
  await page.reload();
  await page.waitForSelector("#tab-findings");
  check("the closed panel is remembered", (await sideWidth()) <= 40);
  await page.locator("#tab-parameters").click();
  check(
    "a tab of the closed panel opens it on that tab",
    (await sideWidth()) > 200 && (await visible("#panel-parameters")),
  );
  await page.locator("#dock-bottom").click();
  const place = await page.locator("#findings-panel").boundingBox();
  const editor = await page.locator("#editor").boundingBox();
  check("the bottom dock puts the panel under the editor", place.y >= editor.y + editor.height - 1);
  const tabbar = await page.locator("#findings-panel .tabbar").boundingBox();
  const sideBody = await page.locator("#findings-panel .side-body").boundingBox();
  check(
    "in the bottom dock the activity bar is a row of tabs with labels above the content",
    tabbar.y < sideBody.y &&
      tabbar.height < 60 &&
      (await page
        .locator("#findings-panel .tabs .label")
        .evaluateAll((ls) => ls.every((l) => getComputedStyle(l).display !== "none"))),
    `${tabbar.y} < ${sideBody.y}`,
  );
  check(
    "each tab shows its name",
    (await page.locator("#findings-panel .tabs .label").allTextContents()).join("|") ===
      "Findings|Parameters|Diagram|Characterisation|Python",
  );
  await page.locator("#splitter").focus();
  const tall = place.height;
  await page.keyboard.press("ArrowUp");
  check(
    "the arrow up grows a bottom panel",
    (await page.locator("#findings-panel").boundingBox()).height === tall + 16,
  );
  await page.locator("#dock-right").click();
  const beside = await page.locator("#editor").boundingBox();
  check(
    "the right dock puts it back",
    (await page.locator("#findings-panel").boundingBox()).x >= beside.x + beside.width - 1 &&
      beside.width < editor.width,
  );
  const sideTabs = await page
    .locator("#findings-panel .tabs .label")
    .evaluateAll((ls) => ls.map((l) => getComputedStyle(l).display));
  check(
    "in the right dock the tabs are icons only",
    sideTabs.every((d) => d === "none"),
    sideTabs.join(),
  );
  check("no page errors", problems.length === 0, problems.join("; "));
  await page.close();
}
