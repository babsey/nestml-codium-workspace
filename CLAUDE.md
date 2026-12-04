# NESTML Codium

uv workspace: `packages/nestml-codium` (engine, HTTP API, CodeMirror UI) and `packages/nestml-mcp-server` (stdio MCP).

## Commands (run from anywhere)
- `make check-all` (from the repo root; the script itself runs from anywhere: `packages/nestml-codium/scripts/check-all.sh`) - lint, format, pytest, UI checks, bundle freshness (~3 min: the Python tests run real NESTML). Run before every commit.
- `check-all.sh --e2e` - adds the real-browser tests (~2 min more); `--matrix` tests NESTML 9.0.0 and 9.0.1 from built wheels; `--all` does everything (~6 min). With make: `make check-all ARGS=--e2e`.
- UI work in `packages/nestml-codium/ui`: `pnpm check` (types and unit tests), `pnpm build`, `pnpm e2e [dialogs|completion|characterisation|delete|diagram|findings|fold|generation|highlight|hover|layout|presets|python|save|setup|static|tabs|theme]`.

## Gotchas
- `workbench/static/` is committed build output. After any UI change run `pnpm build`, or `build:check` fails.
- NESTML must be >=9.0. Models are not portable between 8.x and 9.x. Use `Logger.get_log()`, not `get_messages()`.
- pynestml prints to stdout, which corrupts the worker's JSON-lines protocol. The worker redirects stdout to stderr.
- Findings columns are 0-based and the UI shows column+1. Render server and model text with `textContent` only.
- The e2e tests need a Chromium in `~/.cache/ms-playwright`. The Chrome DevTools plugin can't run here.
- After changing API routes, restart the server. A stale one gives a "Not Found is not valid JSON" error in the UI.
- The GateGuard hook blocks file creation, `rm -rf` and `git checkout --` until you state facts. Prefer `cp` backups and single-file `rm`.

## Conventions
- Max 120 chars per line (ruff, Prettier). Split any source file over 400 lines before adding code.
- Never commit without running `check-all.sh`. Push only when the user asks for it.
- Docs to update with behaviour changes: `LIMITATIONS.md`, `PLAN.md`, `THINGS_TO_KNOW.md`, `OPEN_QUESTIONS.md` (in `packages/nestml-codium/`).
- `make check-all` (with or without `ARGS=--e2e`) outlasts the default 120 s tool timeout: run it in the background and do not edit sources while it runs. Wait for it by process id (`while kill -0 <pid>`): `until ! pgrep -f check-all.sh` matches itself and never ends.
- The server prints its link with a token (`http://127.0.0.1:8766/?t=...`) as the first line of its output; the token changes at every restart, so read it from the background task output file when asked to open the app.
- Restart the app by killing only the process on its port: `pkill -f bin/nestml-codium` also kills the server of a running e2e. A `pkill -f` or `pgrep -f` whose pattern is in the command line of your own shell or monitor matches it (kills it, or never ends): write the pattern so it does not match itself (`[e]2e/run`).
- The e2e browser sometimes dies ("Target crashed", a node segfault under `pnpm`): rerun, and iterate with `node e2e/run.mjs characterisation` from `packages/nestml-codium/ui`.
