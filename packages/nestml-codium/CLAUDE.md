# nestml-codium

Engine, HTTP API and browser editor. The root `CLAUDE.md` has the commands and workspace-wide gotchas.

## Layout (`src/nestml_codium/`)
- `core/` - findings shape, versioned `Workspace` (atomic saves via temp file + `os.link`, `base_version` conflicts).
- `model/` - the NESTML model itself. `model/validate/`: `warm.py` (long-lived worker, JSON lines, SHA-256 cache), `worker.py`, `generation.py` + `generate_worker.py` (code-generation check, `python_standalone` target). `model/spec/`: the language spec (`generate.py` runs in the NESTML interpreter, `build.py`, `load.py`, `data/` shipped snapshots (generated specs go to `~/.local/share/nestml/model_specs`); plan in `plans/language-spec.md`) and what reads it: `completions.py` (completion, hover, the highlighter's vocabulary), `descriptions.py`.
- `workbench/` - `core.py` (`WorkbenchCore`, the one place logic lives), `api.py` (Starlette routes), `environment.py`, `static/` (committed UI build).
- `knowledge/` - fetch of `nest/nestml` models (`models_fetch.py`, `models_cli.py`) and docs (`docs_fetch.py`, `docs_cli.py`, `rst.py` converts them to Markdown); GitHub hosts allowlisted, `.nestml` and `.rst` files only.
- `ui/` - TypeScript source, vitest tests in `test/`, Playwright browser tests in `e2e/`.

## Rules
- New behaviour goes into `WorkbenchCore` first, then a thin route in `api.py`, then the MCP tool if agents need it.
- Every API route is wrapped in `guarded` (loopback only, bearer token, Host/Origin checks). Test the 401 path.
- Blocking work in a route runs through `run_in_threadpool`.
- Generation verdicts: `generated`, `model_errors` (a logged ERROR), `inconclusive` (target crash, never reported as a model error), `timeout`, `internal`.
- Tests: `tests/` for Python; add a unit test in `ui/test/` and a check in `ui/e2e/` for UI behaviour. Run `pnpm e2e` after UI changes.
- Update `LIMITATIONS.md` when a limit changes, and `PLAN.md` / `THINGS_TO_KNOW.md` when design or usage changes.
