// The router (the URL path) and the closable tabs above the editor.
import { api, appendToDoc, check, docText, pageUrl, trackConfirms, trackProblems } from "./lib.mjs";

const code = (name, extra = "") => `model ${name}:\n    state:\n        V_m mV = -70 mV\n${extra}`;

export async function tabs({ browser, server }) {
  console.log("\n== Router and tabs");
  await api(server, "/api/save", { id: "ta", code: code("ta") });
  await api(server, "/api/save", { id: "ta", code: code("ta", "    # v2\n"), base_version: 1 });
  await api(server, "/api/save", { id: "tb", code: code("tb") });
  await api(server, "/api/save", {
    id: "tc",
    code: "model tc:\n    state:\n        V_m mV = -70 mV\n    update:\n        V_m = zzz\n",
  }); // has an error
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const confirms = trackConfirms(page);
  const problems = trackProblems(page);
  const path = () => page.evaluate(() => location.pathname);
  const labels = () => page.locator("#tabstrip .tab .label").allInnerTexts();
  const selected = () => page.locator('#tabstrip .tab[aria-selected="true"] .label').innerText();
  const status = (text) => page.waitForFunction((t) => document.getElementById("status").dataset.model === t, text);

  // -- the router --------------------------------------------------------------------------------
  await page.goto(pageUrl(server, "ta"));
  await status("ta v2");
  check("an old query link becomes the model's path", (await path()) === "/ta/", await path());
  check(
    "the token is taken out of the address and kept in the browser",
    !page.url().includes("?t=") && (await page.evaluate(() => localStorage.getItem("nestml-token"))) === server.token,
    page.url(),
  );
  await page.reload();
  await status("ta v2");
  check("a reload of the plain address works with the kept token", (await path()) === "/ta/", await path());
  check(
    "the page title is the model and its version",
    (await page.title()) === "ta v2 · NESTML Codium",
    await page.title(),
  );
  check("the model has a tab", (await labels()).join() === "ta_v2.nestml");
  await page.goto(`${server.base}/tb/?t=${server.token}`);
  await status("tb v1");
  check("a path opens that model (the server serves the page there)", (await docText(page)).startsWith("model tb"));
  await page.goto(`${server.base}/ta/1/?t=${server.token}`);
  await status("ta v1");
  check("a path with a version opens that version, read-only", await page.locator("#save").isDisabled());
  check("its tab says which version", (await selected()) === "ta_v1.nestml", await selected());

  // -- the state of each model in the list --------------------------------------------------------
  const folder = (id) => page.locator(`#models button.label[data-id="${id}"]:not([data-version])`);
  const file = (id, version) => page.locator(`#models button.label[data-id="${id}"][data-version="${version}"]`);
  const stateOf = (button) => button.locator(".state").getAttribute("class");
  await page.goto(`${server.base}/ta/?t=${server.token}`);
  await status("ta v2");
  await page.waitForSelector("#models button.label[data-version]");
  check(
    "a closed folder shows its newest version and its state",
    (await folder("tc").innerText()).replace(/\s+/g, " ") === "tc v1" &&
      (await stateOf(folder("tc"))).includes("draft"),
  );
  check(
    "an open folder shows neither: its files do, and it knows its newest version",
    (await folder("ta").innerText()).replace(/\s+/g, " ") === "ta" &&
      (await folder("ta").locator(".state").count()) === 0 &&
      (await folder("ta").getAttribute("data-latest")) === "2",
  );
  check("a model whose newest version has errors is a draft", (await stateOf(folder("tc"))).includes("draft"));
  check(
    "the open model's folder is open, its versions are files named like the tabs",
    (await file("ta", 2).innerText()).includes("ta_v2.nestml"),
  );
  check("the newest version is validated", (await stateOf(file("ta", 2))).includes("validated"));
  check("and an older version is sealed", (await stateOf(file("ta", 1))).includes("sealed"));
  check(
    "the icons are named by their title",
    (await page.locator("#models .state.draft").first().getAttribute("title")).startsWith("Draft"),
  );
  check(
    "the version on the screen is highlighted",
    (await page.locator("#models .row.current .name").innerText()) === "ta_v2.nestml",
  );
  await folder("tc").click();
  await page.waitForSelector('#models button.label[data-id="tc"][data-version]');
  check(
    "a folder opens on a click and shows its versions",
    (await file("tc", 1).count()) === 1 && (await path()) === "/ta/",
    await path(),
  );
  await folder("tc").click();
  check("and closes on the next", (await file("tc", 1).count()) === 0);
  await file("ta", 1).click();
  await status("ta v1");
  check("clicking a file opens that version", (await path()) === "/ta/1/", await path());
  await folder("tc").focus();
  await page.keyboard.press("ArrowRight");
  await page.waitForSelector('#models button.label[data-id="tc"][data-version]');
  check(
    "the arrow keys open a folder and keep the focus",
    await page.evaluate(() => document.activeElement.dataset.id === "tc"),
  );
  await page.keyboard.press("ArrowLeft");
  await page.goto(pageUrl(server, "ta"));
  await status("ta v2");
  await page.locator("#tab-parameters").click();
  check(
    "the model name is in the Parameters tab",
    (await page.locator("#parameters-name, #model-id").first().inputValue()) === "ta",
  );
  await page.locator("#tab-python").click(); // the generation check is at the top of the Python panel
  await page.locator("#generation").hover();
  check(
    "the generation check is a button with an icon and a name",
    (await page.locator("#generation svg.icon").count()) === 1 &&
      (await page.locator("#generation").getAttribute("aria-label")) === "Check generation",
  );
  await page.locator("#tab-findings").click();
  await page.goto(`${server.base}/ta/1/?t=${server.token}`);
  await status("ta v1");

  // -- switching and the back button ------------------------------------------------------------
  await folder("tb").click();
  await file("tb", 1).click();
  await status("tb v1");
  check("choosing a model in the list changes the path", (await path()) === "/tb/", await path());
  await page.goBack();
  await status("ta v1");
  check("the back button returns to the earlier model", (await path()) === "/ta/1/", await path());

  // -- tabs keep unsaved text --------------------------------------------------------------------
  await page.locator("#edit-old").click();
  await appendToDoc(page, "# draft\n");
  check("a model with unsaved text shows a dot in its tab", (await page.locator("#tabstrip .tab .dot").count()) === 1);
  await page.locator('#tabstrip .tab:has-text("tb_v1") .main').click();
  await status("tb v1");
  check("switching tabs asks nothing", confirms.messages.length === 0, confirms.messages.join("|"));
  check("the other tab keeps its dot", (await page.locator("#tabstrip .tab .dot").count()) === 1);
  await page.locator('#tabstrip .tab:has-text("ta_v") .main').click();
  await page.waitForFunction(() => document.getElementById("status").textContent.includes("restored"));
  check("coming back restores the unsaved text", (await docText(page)).includes("# draft"));

  // -- closing -----------------------------------------------------------------------------------
  const before = (await labels()).length;
  await page.locator('#tabstrip .tab:has-text("tb_v1") .close').click();
  check("closing another tab removes it", (await labels()).length === before - 1);
  confirms.accept = false;
  await page.locator('#tabstrip .tab:has-text("ta_v") .close').click();
  check(
    "closing a tab with unsaved text asks first",
    confirms.messages.at(-1)?.includes("Discard the unsaved changes in ta"),
    confirms.messages.join("|"),
  );
  check("and declining keeps the tab and the text", (await docText(page)).includes("# draft"));
  confirms.accept = true;
  await page.locator('#tabstrip .tab:has-text("ta_v") .close').click();
  await page.waitForFunction(() => document.getElementById("tabstrip").hidden);
  check("closing the last tab hides the strip and leaves a new model", (await path()) === "/");
  check("no console or page errors", problems.length === 0, problems.join("; "));
  await page.close();

  // -- a browser that has no token, or an old one: the page says what to do (the refused requests are expected) -----
  const stranger = await browser.newPage();
  await stranger.goto(server.base + "/");
  await stranger.waitForSelector("#environment-banner:not([hidden])", { timeout: 30_000 });
  check(
    "a visit with no kept token says to open the link that was printed",
    (await stranger.locator("#environment-banner").innerText()).includes("open the link that nestml-codium printed"),
  );
  await stranger.goto(`${server.base}/?t=an-old-token`);
  await stranger.waitForSelector("#environment-banner:not([hidden])");
  check(
    "an old token says the same, is taken out of the address, and is forgotten",
    !stranger.url().includes("?t=") && (await stranger.evaluate(() => localStorage.getItem("nestml-token"))) === null,
    stranger.url(),
  );
  await stranger.goto(pageUrl(server));
  await stranger.waitForSelector("#models-empty, #models .row", { timeout: 30_000, state: "attached" });
  check("and the new link works again", !(await stranger.locator("#environment-banner").isVisible()));
  await stranger.close();
}
