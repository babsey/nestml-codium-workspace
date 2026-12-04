// Bundles the UI into ../src/nestml_codium/workbench/static (committed, so users need no Node).
// `node build.mjs --check` builds into a temporary folder instead and exits 1 if that differs from the committed
// bundle, i.e. if someone changed the UI source and forgot to rebuild.
import { build } from "esbuild";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const committed = join(here, "..", "src", "nestml_codium", "workbench", "static");
const checking = process.argv.includes("--check");
const out = checking ? mkdtempSync(join(tmpdir(), "nestml-ui-build-")) : committed;
const COPIED = [
  "index.html",
  "app.css",
  "layout.css",
  "side-panel.css",
  "tabs.css",
  "model-list.css",
  "diagram.css",
  "characterisation.css",
  "characterisation-plane.css",
  "characterisation-panels.css",
  "python-panel.css",
  "setup.css",
  "presets.css",
  "favicon.png",
];
mkdirSync(out, { recursive: true });

await build({
  entryPoints: [join(here, "src", "main.ts")],
  outfile: join(out, "app.js"),
  bundle: true,
  format: "esm",
  target: "es2022",
  minify: true,
  sourcemap: false,
  logLevel: checking ? "silent" : "info",
});
for (const file of COPIED) copyFileSync(join(here, file), join(out, file));

if (checking) {
  const produced = ["app.js", ...COPIED];
  const differs = (file) =>
    !existsSync(join(committed, file)) || !readFileSync(join(out, file)).equals(readFileSync(join(committed, file)));
  const stale = produced.filter(differs);
  const unexpected = existsSync(committed) ? readdirSync(committed).filter((file) => !produced.includes(file)) : [];
  rmSync(out, { recursive: true, force: true });
  if (stale.length || unexpected.length) {
    if (stale.length) console.error(`out of date: ${stale.join(", ")}`);
    if (unexpected.length) console.error(`not produced by the build any more: ${unexpected.join(", ")}`);
    console.error("run `pnpm build` in packages/nestml-codium/ui and commit the result");
    process.exit(1);
  }
  console.log("the committed bundle matches the UI source");
}
