// Bundles the UI into ../src/nestml_codium/workbench/static (committed, so users need no Node).
import { build } from "esbuild";
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "src", "nestml_codium", "workbench", "static");
mkdirSync(out, { recursive: true });

await build({
  entryPoints: [join(here, "src", "main.ts")],
  outfile: join(out, "app.js"),
  bundle: true,
  format: "esm",
  target: "es2022",
  minify: true,
  sourcemap: false,
  logLevel: "info",
});
copyFileSync(join(here, "index.html"), join(out, "index.html"));
copyFileSync(join(here, "app.css"), join(out, "app.css"));
copyFileSync(join(here, "favicon.svg"), join(out, "favicon.svg"));
