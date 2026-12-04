// a change of a setting makes only the figures that depend on it again, and the Run bar stays at the top.
import { check } from "./lib.mjs";

export async function changes(c) {
  const { server, page, setting, status } = c;
  // a change of a setting makes only the figures that depend on it again
  await page.evaluate(() => {
    window.__waited = new Set(); // the groups that had a "Computing…" in them at some time
    const root = document.querySelector("#characterisation");
    new MutationObserver(() => {
      for (const g of root.querySelectorAll(".ch-group"))
        if (g.querySelector(".ch-group-body .ch-wait")) window.__waited.add(g.dataset.part);
    }).observe(root, { subtree: true, childList: true });
  });
  const waited = () => page.evaluate(() => [...window.__waited].sort().join("|"));
  const forget = () => page.evaluate(() => window.__waited.clear());
  const bodies = () =>
    page.evaluate(() =>
      Object.fromEntries(
        [...document.querySelectorAll("#characterisation .ch-group")].map((g) => [
          g.dataset.part,
          g.querySelector(".ch-group-body").innerHTML.replace(/ch-clip-[a-z0-9]+/g, "clip"), // the clip ids are random
        ]),
      ),
    );
  await page.waitForFunction(() => {
    // the charts are drawn for the width of the panel (the dock was just changed back)
    const svg = document.querySelector("#characterisation .ch-group:not([hidden]) svg.ch-chart");
    return svg && Math.abs(svg.viewBox.baseVal.width - svg.getBoundingClientRect().width) < 2;
  });
  let was = await bodies();
  await setting("Pulse current (pA)", "400", { settle: true });
  let now = await bodies();
  check(
    "changing the pulse current makes the pulse response again and no other figure",
    (await waited()) === "pulse",
    await waited(),
  );
  check(
    "the other figures are exactly as they were, the pulse response is new",
    ["psp", "train", "sweep", "fi"].every((k) => now[k] === was[k]) && now.pulse !== was.pulse,
    ["psp", "train", "sweep", "fi", "pulse"].filter((k) => now[k] !== was[k]).join(","),
  );
  check("and it has the new current", now.pulse.includes("400 pA from 50 to 150 ms"));
  await forget();
  was = now;
  await setting("Largest current (pA)", "600", { settle: true });
  now = await bodies();
  check(
    "changing the largest current of the f-I curve makes that curve again and no other figure",
    (await waited()) === "fi",
    await waited(),
  );
  check(
    "the others are as they were",
    ["psp", "train", "sweep", "pulse"].every((k) => now[k] === was[k]) && now.fi !== was.fi,
  );
  await forget();
  was = now;
  await setting("Spike weight", "3", { settle: true });
  now = await bodies();
  check(
    "changing the weight of the synaptic response makes that figure again and no other",
    (await waited()) === "psp",
    await waited(),
  );
  check(
    "the others are as they were, the response has the weight",
    ["train", "sweep", "pulse", "fi"].every((k) => now[k] === was[k]) && now.psp.includes("weight 3"),
  );
  await forget();
  was = now;
  await setting("Train rate (Hz)", "100", { settle: true });
  now = await bodies();
  check(
    "changing the rate of the spike train makes the train, the mix and the sweep (which take its weights) again, not the rest",
    (await waited()) === "mix|sweep|train",
    await waited(),
  );
  check(
    "the other figures are as they were, the train has the new rate",
    ["psp", "pulse", "fi"].every((k) => now[k] === was[k]) && now.train.includes("100 Hz"),
  );
  await forget();
  was = now;
  await setting("Train run (ms)", "250", { settle: true });
  now = await bodies();
  check(
    "the length of the train does not change the sweep: it comes back as it was",
    now.sweep === was.sweep && now.train !== was.train,
  );
  check(
    "no other figure was made again: the status does not say the code was generated again",
    !(await status()).startsWith("Generating"),
    await status(),
  );
  await forget();
  await setting("Time step (ms)", "0.2", { settle: true });
  check(
    "the time step is for every figure: all the open ones of the view again (the others when their view is shown)",
    (await waited()) === "mix|psp|sweep|train",
    await waited(),
  );
  await setting("Time step (ms)", "", { settle: true });
  await setting("Pulse current (pA)", "", { settle: true }); // back to the automatic ones
  await setting("Largest current (pA)", "", { settle: true });
  await setting("Spike weight", "", { settle: true });
  await setting("Train rate (Hz)", "", { settle: true });
  await setting("Train run (ms)", "", { settle: true });

  // the ramp is a figure of its own
  await forget();
  await setting("Ramp top current (pA)", "900", { settle: true });
  check(
    "changing the top of the ramp makes the ramp again and no other figure",
    (await waited()) === "ramp",
    await waited(),
  );
  check(
    "the ramp says its new top and where the first spike came",
    await page
      .locator("#characterisation .ch-group[data-part='ramp'] .ch-note")
      .first()
      .innerText()
      .then((t) => /from 0 to 900 pA in 500 ms, into \w+: the neuron fires its first spike at \d+/.test(t)),
  );
  await setting("Ramp top current (pA)", "", { settle: true });

  // the noise is a figure of its own
  await forget();
  await setting("Noise std (pA)", "200", { settle: true });
  check("changing the noise makes the noise again and no other figure", (await waited()) === "noise", await waited());
  const noiseNote = await page.locator("#characterisation .ch-group[data-part='noise'] .ch-note").first().innerText();
  check(
    "the noise says its size and the rate it made",
    /with Gaussian noise of 200 pA .*: \d+ spikes, [\d.]+ Hz\./.test(noiseNote),
    noiseNote,
  );
  // the noise can be an Ornstein-Uhlenbeck current: a choice from a list, with a correlation time
  const noiseKind = async (value) => {
    await c.show("noise");
    await page.locator("#characterisation select[aria-label='Noise kind']").selectOption(value);
    await page.waitForFunction(() => window.__charDone(), null, { timeout: 90_000 });
  };
  await noiseKind("1");
  const ouNote = await page.locator("#characterisation .ch-group[data-part='noise'] .ch-note").first().innerText();
  check(
    "an Ornstein-Uhlenbeck current says so, with its correlation time",
    /Ornstein-Uhlenbeck noise of 200 pA \(correlation time 10 ms, seed 1\)/.test(ouNote),
    ouNote,
  );
  await setting("Noise correlation time (ms)", "40", { settle: true });
  const slowNote = await page.locator("#characterisation .ch-group[data-part='noise'] .ch-note").first().innerText();
  check("a longer correlation time changes the note", /correlation time 40 ms/.test(slowNote), slowNote);
  await setting("Noise correlation time (ms)", "", { settle: true });
  await noiseKind("0"); // white, the default
  await setting("Noise std (pA)", "", { settle: true });

  // the train can be regular, or bursting: a choice from a list
  const kind = async (value) => {
    await c.show("train");
    await page.locator("#characterisation select[aria-label='Train kind']").selectOption(value);
    await page.waitForFunction(() => window.__charDone(), null, { timeout: 90_000 });
  };
  await kind("1");
  const trainNote = await page.locator("#characterisation .ch-group[data-part='train'] .ch-note").first().innerText();
  check("a regular train says so, and has no seed", /^Regular train: \d+ spikes in/.test(trainNote), trainNote);
  await kind("2");
  const burstNote = await page.locator("#characterisation .ch-group[data-part='train'] .ch-note").first().innerText();
  check(
    "a bursting train says so, with its burst",
    /^Bursting train \(bursts of 5 spikes, 5 ms apart\): \d+ spikes in/.test(burstNote),
    burstNote,
  );
  await setting("Spikes in a burst", "8", { settle: true });
  await setting("Gap in a burst (ms)", "2", { settle: true });
  const longNote = await page.locator("#characterisation .ch-group[data-part='train'] .ch-note").first().innerText();
  check(
    "the burst settings change the train",
    /^Bursting train \(bursts of 8 spikes, 2 ms apart\)/.test(longNote),
    longNote,
  );
  await setting("Spikes in a burst", "", { settle: true });
  await setting("Gap in a burst (ms)", "", { settle: true });
  await kind("0"); // Poisson, the default

  // the bar with Run and the status stays at the top while the charts scroll
  const barTop = () =>
    page.evaluate(() => {
      const bar = document.querySelector("#characterisation .ch-bar").getBoundingClientRect();
      const body = document.querySelector(".side-body").getBoundingClientRect();
      return {
        bar: Math.round(bar.top),
        body: Math.round(body.top),
        scrollable:
          document.querySelector(".side-body").scrollHeight > document.querySelector(".side-body").clientHeight,
      };
    });
  await page.setViewportSize({ width: 1400, height: 500 }); // short: the figures are longer than the panel
  await page.evaluate(() => (document.querySelector(".side-body").scrollTop = 0));
  const top = await barTop();
  await page.evaluate(() => (document.querySelector(".side-body").scrollTop = 600));
  const scrolled = await barTop();
  check("the figures are longer than the panel here", top.scrollable);
  check(
    "when they scroll, the bar with Run stays at the top of the panel",
    scrolled.bar === scrolled.body && (await page.locator("#characterisation .ch-run").isVisible()),
    JSON.stringify([top, scrolled]),
  );
  check(
    "and it is not covered by the charts: it is above them",
    await page.evaluate(() => {
      const r = document.querySelector("#characterisation .ch-run").getBoundingClientRect();
      return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest(".ch-run") !== null;
    }),
  );
  await page.evaluate(() => (document.querySelector(".side-body").scrollTop = 0));
  await page.setViewportSize({ width: 1400, height: 900 });
}
