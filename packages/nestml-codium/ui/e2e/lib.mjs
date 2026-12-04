// Shared helpers for the browser tests: result reporting, colour contrast, browser lookup, server lifecycle.
import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// -- results ------------------------------------------------------------------------------------
const results = [];
export function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  -> ${detail}` : ""}`);
  return Boolean(ok);
}
export function summary() {
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  return failed === 0;
}

// -- colour contrast (WCAG) ---------------------------------------------------------------------
const channel = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const luminance = (css) => {
  const [r, g, b] = css
    .match(/[\d.]+/g)
    .slice(0, 3)
    .map(Number)
    .map(channel);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// -- browser ------------------------------------------------------------------------------------
/** A Chromium to drive: $NESTML_E2E_CHROMIUM, else the newest one in Playwright's cache. null if none. */
export function findChromium() {
  if (process.env.NESTML_E2E_CHROMIUM) return process.env.NESTML_E2E_CHROMIUM;
  const base = process.env.PLAYWRIGHT_BROWSERS_PATH || path.join(os.homedir(), ".cache", "ms-playwright");
  if (!existsSync(base)) return null;
  const newest = readdirSync(base)
    .filter((d) => /^chromium-\d+$/.test(d))
    .sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]));
  const inside = ["chrome-linux64/chrome", "chrome-linux/chrome", "chrome-mac/Chromium.app/Contents/MacOS/Chromium"];
  for (const dir of newest) {
    for (const rel of inside) {
      const candidate = path.join(base, dir, rel);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

// -- server -------------------------------------------------------------------------------------
const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

/** Resolve once something accepts TCP connections on the port (the URL is printed slightly before that). */
async function waitForPort(port, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const open = await new Promise((resolve) => {
      const socket = net.connect(port, "127.0.0.1");
      socket.once("connect", () => {
        socket.destroy();
        resolve(true);
      });
      socket.once("error", () => resolve(false));
    });
    if (open) return;
    if (Date.now() > deadline) throw new Error(`nothing listened on port ${port} within ${timeoutMs / 1000} s`);
    await sleep(100);
  }
}

/** Start a throw-away `nestml-codium` on a free port with its own empty workspace and library folders. */
export async function startServer() {
  const dirs = {
    workspace: await mkdtemp(path.join(os.tmpdir(), "nestml-e2e-ws-")),
    library: await mkdtemp(path.join(os.tmpdir(), "nestml-e2e-lib-")),
    docs: await mkdtemp(path.join(os.tmpdir(), "nestml-e2e-docs-")),
    config: await mkdtemp(path.join(os.tmpdir(), "nestml-e2e-config-")), // the settings file: never the real one
  };
  const port = await freePort();
  const child = spawn("uv", ["run", "nestml-codium", "--no-open", "--port", String(port)], {
    cwd: ROOT,
    detached: true, // own process group, so the whole `uv run` tree can be stopped
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      PYTHONUNBUFFERED: "1",
      NESTML_WORKSPACE_DIR: dirs.workspace,
      NESTML_LIBRARY_DIR: dirs.library,
      NESTML_DOCS_DIR: dirs.docs,
      XDG_CONFIG_HOME: dirs.config,
    },
  });
  let output = "";
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`the server did not start within 90 s:\n${output}`)), 90_000);
    child.stdout.on("data", (chunk) => {
      output += chunk;
      const found = output.match(/http:\/\/127\.0\.0\.1:\d+\/\?t=[\w-]+/);
      if (found) {
        clearTimeout(timer);
        resolve(found[0]);
      }
    });
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`the server exited early (code ${code}):\n${output}`));
    });
  });
  const parsed = new URL(url);
  await waitForPort(Number(parsed.port));
  return {
    base: parsed.origin,
    token: parsed.searchParams.get("t"),
    dirs,
    async stop() {
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch {
        /* already gone */
      }
      await sleep(1500);
      await Promise.all(Object.values(dirs).map((dir) => rm(dir, { recursive: true, force: true })));
    },
  };
}

/** Call the server's JSON API directly (to seed data or to act as "another writer"). */
export async function api(server, pathname, body) {
  const response = await fetch(server.base + pathname, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${server.token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return response.json();
}

export const pageUrl = (server, model) =>
  `${server.base}/?t=${server.token}${model ? `&model=${encodeURIComponent(model)}` : ""}`;

export const BROKEN_MODEL = "model broken:\n    state:\n        V_m mV = -70 mV\n    update:\n        V_m = zzz\n";

/** Save a model once under this id (nothing happens if it already exists). */
export async function seedModel(server, id, code) {
  const known = (await api(server, "/api/models")).data.map((m) => m.id);
  if (!known.includes(id)) await api(server, "/api/save", { id, code });
}

/** A model whose code has an error (an unknown name), saved once under the id "broken". */
export const seedBroken = (server) => seedModel(server, "broken", BROKEN_MODEL);

// -- page helpers -------------------------------------------------------------------------------
export const docText = (page) =>
  page.evaluate(() => [...document.querySelectorAll("#editor .cm-line")].map((line) => line.textContent).join("\n"));

export async function setDoc(page, text) {
  await page.locator("#editor .cm-content").click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText(text);
}

/**
 * Wait (up to 10 s) until the model list shows `text`, e.g. "alpha (v2)"; false if it never does.
 * The page says "saved ..." first and refreshes the list after a request of its own, so a check that reads the list
 * right after the status line races with that request (it failed now and then on a busy machine).
 */
export const modelListShows = (page, text) =>
  page
    .waitForFunction(
      // a folder row has its newest version in `data-latest` (an open one does not show it); the text is "name (vN)"
      (t) =>
        [...document.querySelectorAll("#models button.label:not([data-version])")].some(
          (b) => `${b.querySelector(".name").textContent} (v${b.dataset.latest})` === t,
        ),
      text,
      {
        timeout: 10_000,
      },
    )
    .then(
      () => true,
      () => false,
    );

export async function appendToDoc(page, text) {
  await page.locator("#editor .cm-content").click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText(text);
}

/** Answer window.confirm() dialogs: `state.accept` decides, `state.messages` records what was asked. */
export function trackConfirms(page) {
  const state = { accept: false, messages: [] };
  page.on("dialog", (dialog) => {
    state.messages.push(dialog.message());
    return state.accept ? dialog.accept() : dialog.dismiss();
  });
  return state;
}

/** Collect console errors and uncaught page errors (ignoring ones listed in `ignore`). */
export function trackProblems(page, ignore = []) {
  const problems = [];
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error" && !ignore.some((text) => message.text().includes(text))) {
      problems.push(`console: ${message.text()}`);
    }
  });
  return problems;
}
