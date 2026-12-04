// Deleting a version (a file) or a model (a folder) from the model list.
import { api, check, docText, pageUrl, trackConfirms, trackProblems } from "./lib.mjs";

const code = (name, extra = "") => `model ${name}:\n    state:\n        V_m mV = -70 mV\n${extra}`;

export async function deleting({ browser, server }) {
  console.log("\n== Delete a model or a version");
  await api(server, "/api/save", { id: "da", code: code("da") });
  await api(server, "/api/save", { id: "da", code: code("da", "    # v2\n"), base_version: 1 });
  await api(server, "/api/save", { id: "db", code: code("db") });
  await api(server, "/api/save", { id: "dc", code: code("dc") });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const confirms = trackConfirms(page);
  const problems = trackProblems(page);
  const folder = (id) => page.locator(`#models button.label[data-id="${id}"]:not([data-version])`);
  const file = (id, v) => page.locator(`#models button.label[data-id="${id}"][data-version="${v}"]`);
  const bin = (label) => page.locator(`#models button.remove[aria-label="${label}"]`);
  const path = () => page.evaluate(() => location.pathname);
  const status = (text) => page.waitForFunction((t) => document.getElementById("status").dataset.model === t, text);
  const versionsOf = async (id) => (await api(server, `/api/history/${id}`)).data.map((v) => v.version);

  await page.goto(pageUrl(server, "da"));
  await status("da v2");
  await page.waitForSelector("#models button.label[data-version]");
  check("every folder and file has a bin", (await page.locator("#models button.remove").count()) >= 5);

  // -- declining changes nothing -----------------------------------------------------------------
  confirms.accept = false;
  await bin("Delete da_v1.nestml").click({ force: true });
  check(
    "the question names the file and says where it goes",
    confirms.messages.at(-1)?.includes("da_v1.nestml") && confirms.messages.at(-1)?.includes(".trash"),
    confirms.messages.join("|"),
  );
  check("declining deletes nothing", (await versionsOf("da")).join() === "1,2");

  // -- a version that is not on the screen -------------------------------------------------------
  confirms.accept = true;
  await bin("Delete da_v1.nestml").click({ force: true });
  await status("da_v1.nestml");
  check("the file is gone from the server", (await versionsOf("da")).join() === "2");
  await page.waitForFunction(() => !document.querySelector('#models button.label[data-id="da"][data-version="1"]'));
  check(
    "and from the list, while the editor stays on v2",
    (await docText(page)).includes("# v2") && (await file("da", 2).count()) === 1,
  );

  // -- the version on the screen: the newest left is loaded, and its number is not handed out again --
  await api(server, "/api/save", { id: "da", code: code("da", "    # v3\n"), base_version: 2 });
  await page.goto(pageUrl(server, "da"));
  await status("da v3");
  await page.waitForSelector('#models button.label[data-id="da"][data-version="3"]');
  await bin("Delete da_v3.nestml").click({ force: true });
  await status("da v2");
  check(
    "deleting the shown version opens the newest one left",
    (await path()) === "/da/" && (await docText(page)).includes("# v2"),
  );
  const next = await api(server, "/api/save", { id: "da", code: code("da", "    # again\n") });
  check("a deleted number is not used again", next.data.version === 4, JSON.stringify(next));

  // -- a folder ----------------------------------------------------------------------------------
  await folder("db").click();
  // the list may be drawn again after the click on the folder: click the button itself, not where it was
  await bin("Delete the model db with all its versions").dispatchEvent("click");
  await page.waitForFunction(() => !document.querySelector('#models button.label[data-id="db"]'));
  check("deleting a folder removes the model", !(await versionsOf("db")).length);
  check("the model on the screen stays", (await folder("da").count()) === 1);

  // -- the model on the screen, with unsaved text ------------------------------------------------
  await page.locator("#editor .cm-content").click();
  await page.keyboard.insertText("# unsaved\n");
  await bin("Delete the model da with all its versions").click({ force: true });
  check(
    "the question warns about unsaved changes in the editor",
    confirms.messages.at(-1)?.includes("unsaved changes"),
    confirms.messages.at(-1),
  );
  await page.waitForFunction(() => !document.querySelector('#models button.label[data-id="da"]'));
  await page.waitForFunction(() => document.getElementById("status").textContent !== "");
  check(
    "the editor leaves the deleted model (nothing is left to show but the other one or a new model)",
    !(await docText(page)).includes("# unsaved"),
  );
  check("the model is gone", !(await versionsOf("da")).length);
  await page.keyboard.press("Escape");

  // -- the keyboard ------------------------------------------------------------------------------
  await folder("dc").focus();
  await page.keyboard.press("Delete");
  await page.waitForFunction(() => !document.querySelector('#models button.label[data-id="dc"]'));
  check("Delete on a focused row deletes it too", !(await versionsOf("dc")).length);
  check("no console or page errors", problems.length === 0, problems.join("; "));
  await page.close();
}
