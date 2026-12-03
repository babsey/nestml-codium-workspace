// the width of the panel: the charts are as wide as it, drawn again for the width, and their text keeps its size.
import { check } from "./lib.mjs";

export async function width(c) {
  const { page } = c;
  const chartWidth = () =>
    page.evaluate(
      () =>
        document.querySelector("#characterisation .ch-group:not([hidden]) svg.ch-chart")?.getBoundingClientRect()
          .width ?? 0,
    );
  const bodyWidth = () =>
    page.evaluate(() => document.querySelector("#characterisation .ch-body")?.getBoundingClientRect().width ?? 0);
  const narrow = await chartWidth();
  check(
    "a chart is as wide as the panel",
    Math.abs(narrow - (await bodyWidth())) <= 24 && narrow > 150,
    `${narrow} in ${await bodyWidth()}`,
  );
  const textSize = () =>
    page
      .locator("#characterisation .ch-group:not([hidden]) svg.ch-chart text.ch-tick")
      .first()
      .evaluate((t) => {
        const svg = t.ownerSVGElement;
        return (t.getBoundingClientRect().height / svg.getBoundingClientRect().height) * svg.viewBox.baseVal.height;
      });
  const textBefore = await textSize();
  await page.locator("#dock-bottom").click(); // the panel under the editor is much wider
  const widened = await page
    .waitForFunction(
      (n) => {
        const svg = document.querySelector("#characterisation .ch-group:not([hidden]) svg.ch-chart"); // wide, and drawn again for that width
        return (
          svg.getBoundingClientRect().width > n + 150 &&
          Math.abs(svg.viewBox.baseVal.width - svg.getBoundingClientRect().width) < 2
        );
      },
      narrow,
      { timeout: 5000 },
    )
    .then(
      () => true,
      () => false,
    );
  check("when the panel gets wider the charts follow it", widened, `${narrow} -> ${await chartWidth()}`);
  check(
    "and the plot gets the room, not the text: its size does not change",
    Math.abs((await textSize()) - textBefore) < 0.6,
    `${textBefore} -> ${await textSize()}`,
  );
  check(
    "the charts are as wide as the wider panel too",
    Math.abs((await chartWidth()) - (await bodyWidth())) <= 24,
    `${await chartWidth()} in ${await bodyWidth()}`,
  );
  await page.locator("#dock-right").click();
}
