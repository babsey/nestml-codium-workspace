// The Parameters view: one parameter of the model is changed over a range and one measure is made for each value.
import { check } from "./lib.mjs";

export async function screen(c) {
  const { page, setting, requests, view } = c;
  const part = "#characterisation .ch-group[data-part='screen']";
  const note = () => page.locator(`${part} .ch-group-body .ch-note`).first().innerText();
  const dots = () => page.locator(`${part} .ch-group-body circle.ch-dot`).count();
  const settled = () => page.waitForFunction(() => window.__charDone(), null, { timeout: 90_000 });
  requests(); // forget what came before
  const estimate = () => page.locator("#characterisation .ch-estimate").innerText();
  await view("parameters");
  check(
    "the panel says how long the figures that are open take, from the speed of the runs it has seen",
    /^Estimated (under 1 s|about \d+ s)$/.test(await estimate()),
    await estimate(),
  );
  const titles = await page
    .locator("#characterisation .ch-group:not([hidden]) > summary.ch-group-title")
    .allTextContents();
  check("the third view has the parameter screen alone", titles.join("|") === "Parameter screen", titles.join("|"));
  check("it was made when the view was shown, and it alone", (await requests()).join("|") === "screen");
  check(
    "it says which parameter it changed and what it measured, with a point for each value",
    /^tau_m from 5 to 15 ms \(9 values, the model has 10\), each 300 ms: the output rate for a constant current of/.test(
      await note(),
    ) && (await dots()) === 9,
    await note(),
  );
  check(
    "the empty fields say what was chosen and the field offers the parameters of the model",
    (await page.locator("#characterisation input[aria-label='Parameter']").getAttribute("placeholder")) ===
      "auto: tau_m" &&
      (
        await page.locator(`${part} .ch-panel-editor datalist option`).evaluateAll((os) => os.map((o) => o.value))
      ).includes("V_th"),
  );

  // another parameter: the screen alone is made again
  await setting("Parameter", "V_th", { settle: true });
  check(
    "changing the parameter makes the screen again and no other figure",
    (await requests()).join("|") === "screen" && /^V_th from -?[\d.]+ to -?[\d.]+ mV/.test(await note()),
    await note(),
  );
  // another measure, a choice
  await page.locator("#characterisation select[aria-label='Measure']").selectOption("onset");
  await settled();
  check(
    "a measure is chosen from a list: the onset current for each value",
    /the current at which the neuron starts to fire/.test(await note()) && (await dots()) >= 2,
    await note(),
  );
  await page.locator("#characterisation select[aria-label='Measure']").selectOption("psp");
  await settled();
  check(
    "the response to a spike",
    /the peak of the response of V_m to one spike on \w+/.test(await note()) && (await dots()) >= 2,
    await note(),
  );
  // a parameter that the model does not have says so, in place of a figure
  await setting("Parameter", "nothing_like_it", { settle: true });
  check(
    "a parameter that the model has not says so",
    (await page.locator(`${part} .ch-empty`).innerText()).includes("no parameter nothing_like_it") &&
      (await dots()) === 0,
  );
  await setting("Parameter", "", { settle: true });
  await page.locator("#characterisation select[aria-label='Measure']").selectOption("rate");
  await settled();
  check("and the automatic choice is back", /^tau_m from/.test(await note()), await note());

  // a second parameter: a curve for each of its values, with a legend
  await setting("Second parameter", "V_th", { settle: true });
  await setting("Values of the second", "3", { settle: true });
  check(
    "a second parameter makes a curve for each of its values and a legend that names them",
    (await page.locator(`${part} .ch-group-body path.ch-line`).count()) === 3 &&
      (await page.locator(`${part} .ch-legend li`).allTextContents()).every((t) => /^V_th = -?[\d.]+ mV$/.test(t)) &&
      /for each of 3 values of V_th/.test(await note()),
    await note(),
  );
  check("and a point for each pair", (await dots()) === 27, String(await dots()));
  // the same numbers as a heatmap: one is shown at a time
  const heat = `${part} .ch-screen-heat`;
  check(
    "the curves are shown first and the heatmap is hidden",
    (await page.locator(`${part} .ch-screen-curves`).isVisible()) && !(await page.locator(heat).isVisible()),
  );
  await page.locator(`${part} button[data-style='heat']`).click();
  check(
    "the heatmap has a cell for each pair, the frame at the values of the model, and the curves are hidden",
    (await page.locator(`${heat} rect.ch-cell`).count()) === 27 &&
      (await page.locator(`${heat} rect.ch-cell-base`).count()) === 1 &&
      (await page.locator(heat).isVisible()) &&
      !(await page.locator(`${part} .ch-screen-curves`).isVisible()),
  );
  check(
    "the choice is kept in the browser, and the cells have their numbers",
    (await page.evaluate(() => localStorage.getItem("nestml-codium-characterisation-screen-style"))) === "heat" &&
      (await page.locator(`${heat} text.ch-cell-label`).count()) === 27,
  );
  await page.locator(`${part} button[data-style='plane']`).click();
  const plane = `${part} .ch-screen-plane`;
  check(
    "the plane is smooth squares with a hit area for each pair, and the heatmap is hidden",
    (await page.locator(`${plane} rect.ch-hit`).count()) === 27 &&
      (await page.locator(`${plane} rect.ch-px`).count()) > 200 &&
      (await page.locator(`${plane} rect.ch-cell-base`).count()) === 1 &&
      (await page.locator(plane).isVisible()) &&
      !(await page.locator(heat).isVisible()),
  );
  const fill = await page
    .locator(`${plane} rect.ch-px`)
    .first()
    .evaluate((r) => getComputedStyle(r).fill);
  check("the squares of the plane have the colour of the theme, not the default black", fill !== "rgb(0, 0, 0)", fill);
  await page.locator(`${part} button[data-style='curves']`).click();
  await setting("Second parameter", "tau_m", { settle: true });
  check(
    "a second parameter that is the first says so",
    (await page.locator(`${part} .ch-empty`).innerText()).includes("choose another") && (await dots()) === 0,
  );
  await setting("Second parameter", "", { settle: true });
  check("and without it there is one curve again", (await page.locator(`${part} path.ch-line`).count()) === 1);

  // panels: a screen of another parameter is added next to the first, with settings of its own, and removed again
  const blocks = () => page.locator(`${part} .ch-group-body .ch-panel`);
  const headings = () => page.locator(`${part} .ch-group-body .ch-panel > h4`).allTextContents();
  const pick = page.locator(`${part} .ch-panel-pick`);
  await pick.evaluate((i) => {
    for (let d = i.closest("details"); d; d = d.parentElement?.closest("details")) d.open = true;
  });
  check(
    "there is one panel at first, and no button to remove it",
    (await blocks().count()) === 1 && (await page.locator(`${part} .ch-panel-remove`).isHidden()),
  );
  await requests();
  await pick.fill("V_th");
  await page.locator(`${part} .ch-panel-add`).click();
  await settled();
  check(
    "a panel is added for a parameter: the screen is made again, and there are two figures with their parameters",
    (await requests()).join("|") === "screen" && (await headings()).join("|") === "1: tau_m|2: V_th",
    (await headings()).join("|"),
  );
  check(
    "the new panel is a screen of its own, the first is as it was",
    (await blocks().nth(1).innerText()).includes("V_th from") &&
      (await blocks().nth(0).innerText()).includes("tau_m from"),
    JSON.stringify([
      (await blocks().nth(0).innerText()).slice(0, 300),
      (await blocks().nth(1).innerText()).slice(0, 300),
    ]),
  );
  await setting("Values, panel 2", "4", { settle: true });
  const text = (i) => blocks().nth(i).innerText();
  check(
    "a setting of the second panel (its own field, named with its number) changes that panel only",
    (await text(1)).includes("(4 values") && (await text(0)).includes("(9 values"),
    JSON.stringify([(await text(0)).slice(0, 120), (await text(1)).slice(0, 120)]),
  );
  await page.locator(`${part} .ch-panel-remove[aria-label='Remove panel 1']`).click();
  await settled();
  check(
    "a panel is removed with its button: the other is left, with no heading, and still has its own settings",
    (await blocks().count()) === 1 &&
      (await headings()).length === 0 &&
      (await text(0)).includes("V_th from") &&
      (await text(0)).includes("(4 values"),
    JSON.stringify((await text(0)).slice(0, 160)),
  );
  check("and the last panel cannot be removed", await page.locator(`${part} .ch-panel-remove`).first().isHidden());
}
