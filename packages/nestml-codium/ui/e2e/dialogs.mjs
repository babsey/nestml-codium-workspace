// Save, Open… and Library… (the header buttons and their dialogs): empty states, conflicts, unsaved-change prompts.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  api,
  appendToDoc,
  check,
  docText,
  modelListShows,
  pageUrl,
  setDoc,
  sleep,
  trackConfirms,
  trackProblems,
} from "./lib.mjs";

const ALPHA_V1 = "model alpha:\n    state:\n        V_m mV = -70 mV\n";
const ALPHA_V2 = `${ALPHA_V1}    # second version\n`;
const LIB_NEURON = "model iaf_x:\n    state:\n        V_m mV = -70 mV\n";
const LIB_SYNAPSE = "model stdp_y:\n    state:\n        w real = 1.0\n";

export async function dialogs({ browser, server }) {
  console.log("\n== Save, Open… and Library… dialogs");
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  // The page says "saved ..." before a request of its own refreshes the model list. Slow that request down, so a check
  // that reads the list too early fails every time, not now and then on a busy machine (use `modelListShows`).
  await page.route("**/api/models*", async (route) => {
    await sleep(250);
    await route.continue();
  });
  const confirms = trackConfirms(page);
  // the stale save below is deliberate: the browser logs its 409 response as a console error
  const problems = trackProblems(page, ["409 (Conflict)"]);
  const status = () => page.locator("#status").innerText();
  const isOpen = (id) => page.locator(`#${id}`).evaluate((dialog) => dialog.open);
  const waitStatus = (test, arg) => page.waitForFunction(test, arg, { timeout: 30_000 });

  await page.goto(pageUrl(server));
  await page.waitForSelector(".cm-content");

  // -- empty workspace and empty library ---------------------------------------------------------
  await page.locator("#open").click();
  await waitStatus(() => document.getElementById("status").textContent.includes("no saved models"));
  check("Open… with nothing saved says so and opens no dialog", !(await isOpen("open-dialog")), await status());

  await page.locator("#library").click();
  await waitStatus(() => document.getElementById("status").textContent.includes("library is empty"));
  check(
    "Library… with an empty library points to nestml-fetch-models",
    (await status()).includes("nestml-fetch-models"),
  );

  // -- Save ----------------------------------------------------------------------------------------
  await page.locator("#tab-parameters").click(); // the model name is in the Parameters tab
  await page.locator("#model-id").fill("alpha");
  await setDoc(page, ALPHA_V1);
  await page.locator("#save").click();
  await waitStatus(() => document.getElementById("status").textContent.startsWith("saved"));
  check("Save creates version 1", (await status()) === "saved alpha v1", await status());
  check("the model list shows it", await modelListShows(page, "alpha (v1)"));

  check("Save is off while nothing changed", await page.locator("#save").isDisabled());
  check("and New version is on", !(await page.locator("#new-version").isDisabled()));
  await appendToDoc(page, "    # second version\n");
  check("an edit turns Save on", !(await page.locator("#save").isDisabled()));
  await page.locator("#new-version").click();
  await waitStatus(() => document.getElementById("status").textContent === "saved alpha v2");
  check("New version saves version 2 and the list updates", await modelListShows(page, "alpha (v2)"));
  await page.waitForFunction(() => document.getElementById("save").disabled);
  check("Save is off again after saving", await page.locator("#save").isDisabled());

  // -- Open… ---------------------------------------------------------------------------------------
  await page.locator("#open").click();
  await page.waitForSelector("#open-dialog[open]");
  const models = await page.locator("#open-model option").allInnerTexts();
  const versions = await page.locator("#open-version option").allInnerTexts();
  check(
    "Open… lists the saved model and preselects the current one",
    models.includes("alpha") && (await page.locator("#open-model").inputValue()) === "alpha",
    models.join(","),
  );
  check(
    "versions are listed newest first, each marked as having passed the check (Save checks it)",
    versions.join(",") === "v2 ✓,v1 ✓",
    versions.join(","),
  );
  await page.locator("#open-version").selectOption({ label: "v1 ✓" });
  await page.locator("#open-confirm").click();
  await waitStatus(() => document.getElementById("status").textContent === "alpha v1");
  check("opening v1 puts the older text in the editor", (await docText(page)) === ALPHA_V1);
  check("opening a saved, unchanged document asks nothing", confirms.messages.length === 0);
  check("the dialog closed", !(await isOpen("open-dialog")));

  await page.locator("#open").click();
  await page.waitForSelector("#open-dialog[open]");
  await page.locator("#open-cancel").click();
  check(
    "Cancel closes the dialog and changes nothing",
    !(await isOpen("open-dialog")) && (await docText(page)) === ALPHA_V1,
  );

  // -- unsaved changes are never discarded silently -------------------------------------------------
  await page.locator("#edit-old").click(); // v1 is read-only until it is edited as a new version
  await appendToDoc(page, "# unsaved edit\n");
  await page.locator("#open").click();
  await page.waitForSelector("#open-dialog[open]");
  await page.locator("#open-confirm").click(); // newest version of alpha (v2)
  await sleep(600);
  check(
    "unsaved edits trigger a confirmation",
    confirms.messages.at(-1) === "Discard unsaved changes?",
    confirms.messages.join("|"),
  );
  check("declining keeps the edits", (await docText(page)).includes("# unsaved edit"));

  confirms.accept = true;
  await page.locator("#open").click();
  await page.waitForSelector("#open-dialog[open]");
  await page.locator("#open-confirm").click();
  await waitStatus(() => document.getElementById("status").textContent === "alpha v2");
  check("accepting loads the chosen version", (await docText(page)) === ALPHA_V2);

  // -- someone else saved meanwhile: the stale save is refused, not overwritten --------------------
  await api(server, "/api/save", { id: "alpha", code: "# written by another process\n" }); // becomes v3
  await appendToDoc(page, "# my change\n");
  await page.locator("#save").click();
  await waitStatus(() => document.getElementById("status").textContent.startsWith("conflict"));
  check(
    "a stale save shows a conflict",
    (await status()) ===
      "conflict: Nothing saved: the latest version is v3, not v2. Use New version to keep your text.",
    await status(),
  );
  await page.locator("#new-version").click();
  await page.waitForFunction(
    () => document.getElementById("status").textContent === "conflict: base v2 is stale; latest is v3",
  );
  check("so is New version, when its base is stale", true);
  const alpha = await api(server, "/api/models/alpha");
  check(
    "and the other writer's version is intact",
    alpha.data.version === 3 && alpha.data.code.startsWith("# written by"),
  );

  // -- Library… ----------------------------------------------------------------------------------
  const library = server.dirs.library;
  await mkdir(path.join(library, "neurons"), { recursive: true });
  await mkdir(path.join(library, "synapses"), { recursive: true });
  await writeFile(path.join(library, "neurons", "iaf_x.nestml"), LIB_NEURON);
  await writeFile(path.join(library, "synapses", "stdp_y.nestml"), LIB_SYNAPSE);

  await page.locator("#library").click();
  await page.waitForSelector("#library-dialog[open]");
  const groups = await page.locator("#library-model optgroup").evaluateAll((all) => all.map((g) => g.label));
  const names = await page.locator("#library-model option").allInnerTexts();
  check("Library… groups models by kind", groups.join(",") === "neurons,synapses", groups.join(","));
  check("and lists them by name", names.join(",") === "iaf_x,stdp_y", names.join(","));
  await page.locator("#library-cancel").click();
  check("Cancel closes the library dialog", !(await isOpen("library-dialog")));

  await page.locator("#library").click();
  await page.waitForSelector("#library-dialog[open]");
  await page.locator("#library-model").selectOption("synapses/stdp_y");
  await page.locator("#library-confirm").click(); // the document has unsaved edits and confirms.accept is true
  await waitStatus(() => document.getElementById("status").textContent.includes("from the library"));
  check("Load puts the library model in the editor", (await docText(page)) === LIB_SYNAPSE);
  check("the id box takes the model's name", (await page.locator("#model-id").inputValue()) === "stdp_y");
  check("the status says it is not saved yet", (await status()).includes("not saved yet"), await status());
  check("nothing reached the workspace yet", !(await api(server, "/api/models")).data.some((m) => m.id === "stdp_y"));

  confirms.accept = false;
  await page.locator("#open").click();
  await page.waitForSelector("#open-dialog[open]");
  await page.locator("#open-confirm").click();
  await sleep(600);
  check(
    "a loaded library model counts as unsaved work",
    (await docText(page)) === LIB_SYNAPSE,
    confirms.messages.at(-1),
  );

  await page.locator("#save").click();
  await waitStatus(() => document.getElementById("status").textContent.startsWith("saved"));
  check("Save then stores it as a workspace model", (await status()) === "saved stdp_y v1", await status());
  check("and it appears in the model list", await modelListShows(page, "stdp_y (v1)"));

  check("no console or page errors", problems.length === 0, problems.join(" ; "));
  await page.close();
}
