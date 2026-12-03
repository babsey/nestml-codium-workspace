// every kind of box is readable in the dark theme.
import { check, pageUrl } from "./lib.mjs";

export async function dark(c) {
  const { browser, server } = c;
  // -- every kind of box is readable in the dark theme too ----------------------------------------------
  const dark = await browser.newPage({ viewport: { width: 1400, height: 800 }, colorScheme: "dark" });
  await dark.goto(pageUrl(server, "wf"));
  await dark.locator("#tab-diagram").click();
  await dark.waitForSelector("#diagram .dg-node");
  const contrasts = await dark.locator("#diagram .dg-node").evaluateAll((gs) => {
    const channel = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const lum = (css) => {
      const [r, g, b] = css
        .match(/[\d.]+/g)
        .slice(0, 3)
        .map(Number)
        .map(channel);
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    return gs.map((g) => {
      const fill = lum(getComputedStyle(g.querySelector("rect")).fill);
      const ratios = [...g.querySelectorAll("text")].map((t) => {
        const [hi, lo] = [fill, lum(getComputedStyle(t).fill)].sort((a, b) => b - a);
        return (hi + 0.05) / (lo + 0.05);
      });
      const classes = g.getAttribute("class").replace("dg-node", "").trim().split(" ");
      return { kind: classes[0] === "block" ? classes[1] : classes[0], worst: Math.min(...ratios) };
    });
  });
  const kinds = new Set(contrasts.map((c) => c.kind));
  check(
    "the dark theme draws every kind of box: the six blocks",
    ["input-block", "output-block", "equations", "update", "state-block", "params-block"].every((k) => kinds.has(k)),
    [...kinds].join(","),
  );
  const weak = contrasts.filter((c) => c.worst < 4.5);
  check(
    "and every box's text is readable on its fill (4.5:1)",
    weak.length === 0,
    weak.map((c) => `${c.kind} ${c.worst.toFixed(1)}`).join(", "),
  );
  const rowContrasts = await dark.locator("#diagram .dg-row").evaluateAll((rows) => {
    const channel = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const lum = (css) => {
      const [r, g, b] = css
        .match(/[\d.]+/g)
        .slice(0, 3)
        .map(Number)
        .map(channel);
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    return rows.map((row) => {
      const own = getComputedStyle(row.querySelector("rect")).fill;
      const clear = own === "rgba(0, 0, 0, 0)" || own === "transparent";
      const fill = clear ? getComputedStyle(row.closest(".block").querySelector(".dg-block-frame")).fill : own;
      const [hi, lo] = [lum(fill), lum(getComputedStyle(row.querySelector(".dg-row-text")).fill)].sort((a, b) => b - a);
      return { kind: row.getAttribute("class").replace("dg-row", "").trim(), ratio: (hi + 0.05) / (lo + 0.05) };
    });
  });
  check(
    "the rows of the blocks are readable in the dark theme: conditions, statements and emit_spike()",
    rowContrasts.length === 13 && rowContrasts.every((r) => r.ratio >= 4.5),
    rowContrasts.map((r) => `${r.kind} ${r.ratio.toFixed(1)}`).join(", "),
  );
  await dark.close();
}
