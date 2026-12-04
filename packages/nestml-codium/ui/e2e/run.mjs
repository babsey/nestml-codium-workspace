// Opt-in browser tests: `pnpm e2e` (or `pnpm e2e dialogs|completion|characterisation|delete|diagram|findings|fold|generation|highlight|hover|layout|presets|python|save|setup|static|tabs|theme` for one part).
//
// Starts a throw-away `nestml-codium` (temporary workspace and library, free port), opens the real page in
// headless Chromium and drives it. Needs Python deps installed (`uv sync`) and a Chromium: set
// NESTML_E2E_CHROMIUM=/path/to/chrome, or let it use Playwright's cache (`npx playwright-core install chromium`).
// Exit codes: 0 all passed, 1 a check failed, 2 could not run (no browser, server did not start).
import { chromium } from "playwright-core";
import { characterisation } from "./characterisation.mjs";
import { deleting } from "./delete.mjs";
import { diagram } from "./diagram.mjs";
import { dialogs } from "./dialogs.mjs";
import { findings } from "./findings.mjs";
import { fold } from "./fold.mjs";
import { generation } from "./generation.mjs";
import { completion } from "./completion.mjs";
import { highlight } from "./highlight.mjs";
import { hover } from "./hover.mjs";
import { layout } from "./layout.mjs";
import { presets } from "./presets.mjs";
import { pythonTab } from "./python.mjs";
import { findChromium, startServer, summary } from "./lib.mjs";
import { save } from "./save.mjs";
import { setup } from "./setup.mjs";
import { staticFiles } from "./static.mjs";
import { tabs } from "./tabs.mjs";
import { theme } from "./theme.mjs";

const SCENARIOS = {
  dialogs,
  completion,
  characterisation,
  delete: deleting,
  diagram,
  findings,
  fold,
  generation,
  highlight,
  hover,
  layout,
  presets,
  python: pythonTab,
  save,
  setup,
  static: staticFiles,
  tabs,
  theme,
}; // dialogs first: it expects an empty workspace and library
const only = process.argv[2];
if (only && !(only in SCENARIOS)) {
  console.error(`unknown part "${only}"; choose one of: ${Object.keys(SCENARIOS).join(", ")}`);
  process.exit(2);
}

const executablePath = findChromium();
if (!executablePath) {
  console.error(
    "No Chromium found. Set NESTML_E2E_CHROMIUM=/path/to/chrome, or run `npx playwright-core install chromium`.",
  );
  process.exit(2);
}

let server;
let browser;
try {
  server = await startServer();
  console.log(`server: ${server.base}   browser: ${executablePath}`);
  browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
  });
  for (const [name, scenario] of Object.entries(SCENARIOS)) {
    if (!only || only === name) await scenario({ browser, server });
  }
} catch (error) {
  console.error(`\ne2e aborted: ${error.message}`);
  process.exitCode = 2;
} finally {
  await browser?.close();
  await server?.stop();
}
if (!process.exitCode && !summary()) process.exitCode = 1;
