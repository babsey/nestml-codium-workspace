// The comments and docstrings above the code of a model start collapsed when it is opened, and fold and unfold from the
// gutter. Nothing in the text changes by it, and typing does not collapse it again.
import { check, pageUrl, seedModel, trackProblems } from "./lib.mjs";

const BODY = "model NAME:\n    state:\n        V_m mV = -70 mV\n    update:\n        V_m += 1 mV\n";
const COMMENTS = `# fold_comments\n#\n# What it is.\n# Where it comes from.\n${BODY.replace("NAME", "fold_comments")}`;
const DOCSTRING = `"""\nfold_docs\n\nThe docstring above the model.\n"""\n${BODY.replace("NAME", "fold_docs")}`;
const PLAIN = BODY.replace("NAME", "fold_plain");

export async function fold({ browser, server }) {
  console.log("\n== Collapsed header");
  await seedModel(server, "fold_comments", COMMENTS);
  await seedModel(server, "fold_docs", DOCSTRING);
  await seedModel(server, "fold_plain", PLAIN);
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const problems = trackProblems(page);
  const lines = () => page.evaluate(() => [...document.querySelectorAll("#editor .cm-line")].map((l) => l.textContent));
  const folded = () => page.locator("#editor .cm-foldPlaceholder").count();
  // the gutter also holds a hidden copy of the marker, to size itself: the one that is shown
  const marker = (title) => page.locator(`.cm-foldGutter span[title='${title}']`).filter({ visible: true });
  const open = async (id) => {
    await page.goto(pageUrl(server, id));
    await page.waitForFunction((id) => document.querySelector("#status")?.dataset.model?.startsWith(id), id, {
      timeout: 30_000,
    });
  };

  await open("fold_comments");
  const shown = await lines();
  check(
    "a model with comments above its code opens with them collapsed: the first line stays, the code is there",
    (await folded()) === 1 &&
      shown[0].startsWith("# fold_comments") &&
      !shown.some((l) => l.includes("What it is")) &&
      shown.some((l) => l.startsWith("model fold_comments:")),
    shown.join(" | "),
  );
  check("opening it did not change the text: there is nothing to save", await page.locator("#save").isDisabled());
  await marker("Unfold line").click();
  const open_ = await lines();
  check(
    "the marker in the gutter unfolds it, and every line of it is there again",
    (await folded()) === 0 && open_.includes("# What it is.") && open_.includes("# Where it comes from."),
    open_.join(" | "),
  );
  await page.locator("#editor .cm-content").click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type("# typed");
  check("typing does not collapse it again", (await folded()) === 0 && (await lines()).includes("        V_m += 1 mV"));
  await marker("Fold line").click();
  check("and the marker folds it", (await folded()) === 1 && !(await lines()).includes("# What it is."));

  await open("fold_docs");
  const docs = await lines();
  check(
    "a docstring above the model starts collapsed too",
    (await folded()) === 1 &&
      docs[0].startsWith('"""') &&
      !docs.some((l) => l.includes("The docstring")) &&
      docs.some((l) => l.startsWith("model fold_docs:")),
    docs.join(" | "),
  );

  await open("fold_plain");
  check(
    "a model with no comments above it has nothing collapsed and nothing to fold",
    (await folded()) === 0 && (await marker("Fold line").count()) === 0,
  );
  check("no console errors or failed requests", problems.length === 0, problems.join("; "));
  await page.close();
}
