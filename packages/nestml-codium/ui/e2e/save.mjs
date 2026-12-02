// Save as in nest-codium: it rewrites the newest version in place and is off while nothing changed; New version makes
// the next one; a file changed elsewhere is not overwritten.
import { api, appendToDoc, check, docText, pageUrl, setDoc, trackProblems } from "./lib.mjs";

const code = (extra = "") => `model sv:\n    state:\n        V_m mV = -70 mV\n${extra}`;

export async function save({ browser, server }) {
  console.log("\n== Save: in place, New version, no changes");
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const problems = trackProblems(page, ["409"]); // the refused saves below are deliberate
  const status = (text) => page.waitForFunction((t) => document.getElementById("status").textContent === t, text);
  const versions = async () => (await api(server, "/api/history/sv")).data.map((v) => v.version);
  const saved = async () => (await api(server, "/api/models/sv")).data;

  await page.goto(pageUrl(server));
  await page.locator("#tab-parameters").click();
  await page.locator("#model-id").fill("sv");
  await setDoc(page, code());
  check("a model that was never saved can be saved", !(await page.locator("#save").isDisabled()));
  check("but has no version to make a new one of", await page.locator("#new-version").isDisabled());
  await page.locator("#save").click();
  await status("saved sv v1");
  check("the first Save makes version 1", (await versions()).join() === "1");
  await page.waitForFunction(() => document.getElementById("save").disabled);
  check("then Save is off", await page.locator("#save").isDisabled());
  await page.keyboard.press("ControlOrMeta+s"); // nothing to save: nothing happens
  check("and Ctrl+S does nothing", (await versions()).join() === "1");

  // -- Save rewrites the version --------------------------------------------------------------------
  await appendToDoc(page, "    # edited\n");
  check("an edit turns Save on", !(await page.locator("#save").isDisabled()));
  await page.keyboard.press("ControlOrMeta+s");
  await page.waitForFunction(() => document.getElementById("save").disabled);
  check(
    "Save rewrites v1: no new version",
    (await versions()).join() === "1" && (await saved()).code.includes("# edited"),
  );
  check("and the status says so", (await page.locator("#status").innerText()) === "saved sv v1");
  await appendToDoc(page, "    # again\n");
  await page.locator("#save").click();
  await page.waitForFunction(() => document.getElementById("save").disabled);
  check(
    "a second Save rewrites it again",
    (await versions()).join() === "1" && (await saved()).code.includes("# again"),
  );

  // -- New version -----------------------------------------------------------------------------------
  await appendToDoc(page, "    # next\n");
  await page.locator("#new-version").click();
  await status("saved sv v2");
  check(
    "New version makes v2 and keeps v1's text",
    (await versions()).join() === "1,2" && (await saved()).version === 2,
  );
  check("v1 still has its own text", !(await api(server, "/api/models/sv?version=1")).data.code.includes("# next"));
  await page.locator("#new-version").click();
  await status("saved sv v3");
  check("New version works without edits too", (await versions()).join() === "1,2,3");

  // -- a file changed elsewhere is not overwritten ---------------------------------------------------
  await page.goto(pageUrl(server, "sv"));
  await status("sv v3");
  const hash = (await saved()).hash;
  await appendToDoc(page, "    # mine\n");
  await api(server, "/api/save", {
    id: "sv",
    code: code("    # elsewhere\n"),
    base_version: 3,
    overwrite: true,
    base_hash: hash,
  });
  await page.locator("#save").click();
  await page.waitForFunction(() => document.getElementById("status").textContent.startsWith("conflict"));
  check(
    "Save is refused and says why",
    (await page.locator("#status").innerText()).includes("changed since you opened it"),
    await page.locator("#status").innerText(),
  );
  check(
    "the other change is intact and the text stays in the editor",
    (await saved()).code.includes("# elsewhere") && (await docText(page)).includes("# mine"),
  );
  await page.locator("#new-version").click();
  await page.waitForFunction(
    () =>
      document.getElementById("status").textContent.startsWith("conflict") ||
      document.getElementById("status").textContent === "saved sv v4",
  );
  // base v3 is still the latest, so New version keeps the text as v4
  check(
    "New version keeps the user's text",
    (await versions()).join() === "1,2,3,4" && (await saved()).code.includes("# mine"),
  );

  // -- an old version is read-only -------------------------------------------------------------------
  await page.goto(`${server.base}/sv/1/?t=${server.token}`);
  await status("sv v1");
  check(
    "an old version: Save and New version are both off",
    (await page.locator("#save").isDisabled()) && (await page.locator("#new-version").isDisabled()),
  );
  await page.locator("#edit-old").click();
  await appendToDoc(page, "    # from v1\n");
  await page.locator("#save").click();
  await status("saved sv v5");
  check(
    "an old version edited as new version is saved as the next one, never over the newest",
    (await versions()).join() === "1,2,3,4,5" && (await saved()).code.includes("# from v1"),
  );
  check("no console or page errors", problems.length === 0, problems.join("; "));
  await page.close();
}
