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
  const status = (text) => page.waitForFunction((t) => document.getElementById("status").textContent === t, text);

  // -- the router --------------------------------------------------------------------------------
  await page.goto(pageUrl(server, "ta"));
  await status("ta v2");
  check("an old query link becomes the model's path", (await path()) === "/ta/", await path());
  check("the token stays in the address", page.url().includes("?t="));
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
  const stateOf = (text) =>
    page.locator("#models li", { hasText: text }).first().locator(".state").getAttribute("class");
  await page.goto(`${server.base}/ta/?t=${server.token}`);
  await status("ta v2");
  await page.waitForSelector("#models li.version");
  check("a model whose newest version passed the check is validated", (await stateOf("ta (v2)")).includes("validated"));
  check("a model whose newest version has errors is a draft", (await stateOf("tc (v1)")).includes("draft"));
  check("the open model lists its versions: the newest as the model", (await stateOf("v2")).includes("validated"));
  check("and an older version as sealed", (await page.locator("#models li.version .state.sealed").count()) === 1);
  check(
    "the icons are named by their title",
    (await page.locator("#models .state.draft").first().getAttribute("title")).startsWith("Draft"),
  );
  await page.locator("#models li.version", { hasText: "v1" }).click();
  await status("ta v1");
  check("clicking a version opens it", (await path()) === "/ta/1/", await path());
  await page.goto(pageUrl(server, "ta"));
  await status("ta v2");
  await page.locator("#tab-parameters").click();
  check(
    "the model name is in the Parameters tab",
    (await page.locator("#parameters-name, #model-id").first().inputValue()) === "ta",
  );
  await page.locator("#generation").hover();
  check(
    "the generation check is an icon button with a name",
    (await page.locator("#generation svg.icon").count()) === 1 &&
      (await page.locator("#generation").getAttribute("aria-label")) === "Check generation",
  );
  await page.locator("#tab-findings").click();
  await page.goto(`${server.base}/ta/1/?t=${server.token}`);
  await status("ta v1");

  // -- switching and the back button ------------------------------------------------------------
  await page.locator("#models li", { hasText: "tb (v1)" }).click();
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
}
