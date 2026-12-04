# nestml-codium: plan

Engine and web editor for NESTML (`.nestml`). Mirrors `nest-codium` in `../nest-codium-workspace`.
Never imports `mcp` (enforced by a boundary test). Source files stay under 400 lines, lines under 120 chars.

## Decisions

- Standalone: no dependency on nest-codium.
- Python 3.12 (`requires-python >=3.11`), `pynestml` (NESTML 9.x) in-process for validation.
- UI: CodeMirror 6 web app (TypeScript, esbuild, pnpm). Built output is committed.

## Layout

- `core/`: `workspace.py` (versioned `models/<id>/<id>_v<N>.nestml`, never overwrites, stale base is
  refused with a diff), `findings.py` (`{severity, code, message, line, column, suggestion}`).
- `model/validate/`: parse and semantic check with pynestml. Call `init_predefined()` (units, types,
  functions, variables) first. Map `Logger` messages `(artifact, node, level, code, location, text)`
  to findings using `location.get_start_line()` / `get_start_column()`. Run in a worker subprocess
  because the pynestml `Logger` is global state and parsing can raise `RecursionError`.
- `model/spec/`: keywords, builtins, units, completions, hover docs (now generated from NESTML: see item 17).
- `generate/`: optional NEST code generation wrapper (output dir and log).
- `workbench/`: Starlette API on 127.0.0.1 with Host/Origin checks and a bearer token. Routes:
  `/api/{models, check, save, completions, history, state, generate}`. `WorkbenchCore` is shared with
  the MCP server. `wiring.py` is the composition root.
- `cli.py`: `nestml-codium [--port --workspace --library-dir --docs-dir --no-open]`, with the settings file (`workbench/settings.py`).
- `ui/`: NESTML `StreamLanguage` (keywords, `#` and `"""` comments, `V_m'` derivatives, units,
  `@decorators`, `<-`), lint diagnostics, completions, model explorer, findings panel, versions and diff.
  `Backend` interface with `Api` (HTTP) and `McpBackend` (MCP App).

## Build order and status

1. Scaffold, tooling, boundary test: DONE.
2. Findings and versioned workspace: DONE (`core/`, 6 tests).
3. pynestml validator and worker: DONE (`model/validate/`; valid, syntax and unresolved-symbol cases tested).
4. Workbench core, Starlette API, launcher, CLI: DONE (`workbench/`, `wiring.py`, `cli.py`; 7 API tests).
5. UI: language, editor, findings and model panels, tokenizer tests: DONE and built; NOT yet exercised in a
   real browser (no Chrome on the dev machine).
   5b. Model library: DONE. `knowledge/models_fetch.py` downloads `nest/nestml` `models/` from GitHub into the shared folder
   (`~/.local/share/nestml/library`), `knowledge/models_cli.py` is `nestml-fetch-models`, and `WorkbenchCore`
   has `fetch_library`, `library`, `library_model`, `import_library_model` (20 offline tests).
   5c. Model docs: DONE. `knowledge/docs_fetch.py` + `nestml-fetch-docs` store `doc/models_library/*.rst` as
   Markdown. `WorkbenchCore.fetch_docs/docs/doc`; MCP tool `fetch_model_docs` and resources `nestml://docs/models[/{name}]`, `nestml://docs/functions`, `nestml://docs/language`,
   `nestml://library[/{kind}/{name}]` (`server_docs.py`, `server_library.py`).
   Also done: read-only HTTP routes `/api/library` and `/api/library/{kind}/{name}` and the header "Library…"
   button (grouped list, loads into the editor unsaved). Not done: a "Fetch from GitHub" button in the UI.
6. NEXT: browser-level check of the UI, then `McpBackend` (MCP App delivery), then `generate/`.
7. Concurrent-save `FileExistsError`: FIXED (atomic exclusive publish, retry on the next number, conflict when a
   base version is given; 5 new tests). 8. Validation speed: DONE. `model/validate/warm.py` (`WarmValidator`: persistent pynestml worker, result cache, timeout,
   crash recovery, recycling), `worker --serve`, `core.check/warm_up/close`, CLI pre-warm, HTTP check in a thread.
   Measured: small model about 2.0 s to 0.4-0.6 s, 5.6 KB model about 2.7 s to 1.4 s, repeat 0.02 ms (12 new tests).
8. Findings UI: DONE. A panel with count badges, All/Errors/Warnings filter, checking / up-to-date / failed state,
   clickable rows (select the whole word), a header pill, whole-word underlines, F8 / Shift+F8, `findings-model.ts`
   - `findings-panel.ts`, 25 new vitest tests (jsdom). Checked in headless Chromium: light, dark, phone width and a
     scripted run (17 checks: click, filters, F8, live re-check, failure and recovery). Also fixed: header overflow
     on narrow screens, light gutter and invisible cursor in dark mode, the favicon 404.
9. `examples/iaf_psc_delta.nestml` checked against NESTML's own model by simulation (Python standalone target) and
   FIXED: the spike jump was 1e-6 mV instead of 1 mV and the refractory countdown ran 1000x too fast; it now matches
   the official model exactly. The validator now reports silent unit scale factors as `IMPLICIT_UNIT_FACTOR`
   warnings, and `test_examples` requires examples to be free of warnings (3 new tests).
10. Browser tests: DONE. `pnpm e2e` (`ui/e2e/`, `playwright-core`) drives Save, Open…, Library…, the findings panel and
    dark/light contrast (caret, tooltips, buttons) in headless Chromium (now 95 checks, about 25 s, mutation-checked).
    Also: Prettier (120 columns) for the UI, `favicon.svg`.
11. `get_nestml_environment` MCP tool: DONE (`workbench/environment.py`, `WarmValidator.status()`,
    `WorkbenchCore.environment()`, `WorkbenchLauncher.running`). It checks that the validator's interpreter can
    import both NESTML and this package.
12. NESTML in the package and tests with NESTML: DONE. Built wheels checked (ship the editor assets and both entry
    points). `packages/nestml-codium/scripts/test-nestml-versions.sh` runs the suite from the installed wheels in clean environments. It
    found and fixed a real break on NESTML 8.2.0 (`Logger.get_messages()` returned a different shape; now
    `get_log()`). New `test_example_simulation.py` (8 tests that generate Python code with NESTML and simulate the
    example; 7 fail on the old broken example). DECIDED: the supported floor is `NESTML>=9.0` (the example cannot be
    generated on NESTML 8); the wheel requires `nestml>=9.0`, the installer refuses 8.x, and 9.0.0 and 9.0.1 both pass
    all 101 tests (135 after step 15).
13. `supported` / `warning` in the environment report: DONE. `get_nestml_environment` now flags an interpreter whose
    NESTML is older than 9.0 (`NESTML_PYTHON` can bypass the installer's floor) without claiming the validator cannot
    run (`ready` is unchanged); unknown versions are `null`, not unsupported. A test keeps `MIN_NESTML` equal to the
    requirement in `pyproject.toml`. Checked with a real interpreter that has NESTML 8.3.0.
14. Code generation check: DONE. `model/validate/generate_worker.py` (classify: generated / model_errors / inconclusive),
    `model/validate/generation.py` (process per call, process-group kill on timeout, cache), `core.check_generation`,
    `POST /api/generation`, MCP `check_generation`, environment report, and the editor's "Check generation" dialog
    (`ui/src/generation.ts`, `dom.ts`). Designed from a measurement over the 40 official models: the Python target
    cannot generate any official synapse and 5 neurons, so those are `inconclusive`, never errors. Also fixed along the
    way: secondary text contrast in the light theme (new `--muted`), the e2e harness racing the server's start.
    Tests: 22 Python, 12 UI unit, 12 browser checks for the dialog, 14 theme checks.
15. One command for every check: DONE. `packages/nestml-codium/scripts/check-all.sh [--e2e] [--matrix] [--all]` (all steps run, summary,
    exit code) and `pnpm build:check` (the committed editor bundle must match the UI source). Failure paths tested.
    NEXT: the other gaps in `LIMITATIONS.md`.
16. Language spec: STARTED. Steps 1, 2 and part of 4 of `plans/language-spec.md` are done: `model/spec/` (generator, builder,
    loader), `nestml-gen-spec [--check]` (output in `~/.local/share/nestml/model_specs`) and the shipped 9.0.0 and 9.0.1 snapshots. Completion, hover and the highlighter read the spec
    (`GET /api/vocabulary`); the MCP server serves it as `nestml://spec[/{section}]`.

Differences from the first plan: the vocabulary is `model/spec/` (generated from NESTML, not a static table),
`knowledge/` fetches the NESTML models and docs, `generate/` is not built, the API has no `/api/history` diff endpoint (the UI diffs in the browser from two versions' texts), and `Backend` has only the HTTP implementation.

See also: `LIMITATIONS.md`, `OPEN_QUESTIONS.md`, `THINGS_TO_KNOW.md` in this folder.

## Verification

- `uv run pytest -q` and `uv run ruff check .` (tests must pass before any commit).
- `cd ui && pnpm install && pnpm check && pnpm build`.
- Manual: `uv run nestml-codium`, open a `.nestml`, check highlighting, introduce an error and see a
  line/column diagnostic, save and see a new version.

## Findings so far

- Syntax errors come back with line and column from `Logger`.
- Without `init_predefined()`, units like `mV` are reported unknown and parsing recurses; always init first.

12. Workbench layout (from nest-codium): DONE. Activity bar (models, library explorers), resizable explorer and findings
    panels, icon toolbar in button groups, versions menu (old versions read-only, "Edit as new version"), compare menu
    with previous/next change (`@codemirror/merge`), undo/redo. Right panel with icon bar (Findings cards, Parameters
    editor), dock right/bottom (at the bottom the bar is a row of tabs with labels above the content), URL-path router
    and closable tabs above the editor, a status bar under the editor (status text and the check summaries as plain
    text). Parameters tab with a Parameters and a State section. Browser scenarios `pnpm e2e layout` and `pnpm e2e tabs`.
13. Diagram tab (right panel): DONE. The workflow of the model from its text: with Split off one block per part (inputs,
    equations, state, parameters, update, handlers, output) in fixed columns, with Split on a box per variable and
    equation in code style, layered with dagre; ports (in on the left, out on the right), hover highlights the arrows,
    Details and Left-right toggles, Copy Mermaid, drag, zoom, click to the line. `pnpm e2e diagram`.
14. Characterisation tab (right panel): DONE. The figures of the NESTML model pages and some more, for the model on the
    screen: synaptic response, response to a spike train (Poisson, regular or bursting), output rate against input rate,
    excitatory and inhibitory trains together, response to a current pulse, to a current ramp and to a noisy current, and the f-I curve with a fine segment of 10
    currents below and 10 above the onset, 1 pA apart, shown as a zoom. From the code of
    NESTML's Python target, no NEST: `model/characterise/` (options, experiments, worker, runner, store), `POST
    /api/characterisation` and `/api/characterisation/stored`, `ui/src/characterisation-*.ts`, `pytest
    tests/test_characterise_*.py`, `pnpm e2e characterisation`. Finished runs are files in `<workspace>/.characterisation/`,
    the charts follow the model (a stored run at once, else a run by itself) and the width of the panel. Checked over all
    30 official neurons: 24 run, 6 cannot (generated code that does not run or no code).
    The parts are shown as they are made (the f-I curve grows a point at a time) and a run can be stopped.
    A variable picker chooses the state variables of the trace charts. Each figure is a group that can be closed, with its own settings; a change of a setting makes only that figure (and what depends on it) again, from parts that are kept one by one.
    A figure that is closed is not made; an opened figure with no plot is. The Run bar stays at the top of the panel
    while the charts scroll.
    Each chart can be saved as SVG and its numbers as CSV (hover buttons). The onset current is measured (the formula
    is confirmed by two runs, else searched). Two characterisations run at once, never two of one model text. The part
    cache is keyed with the NESTML version and an engine number.
    The tab has three views (Synapse, Stimuli, Parameters); the last screens one parameter of the model (the rate, the
    response to a spike or the onset current against its value).
    The screen takes a second parameter (a curve for each of its values, a heatmap, or a smooth plane). It is a list of panels, added and removed for any parameter, each with settings of its own and kept on its own.
    The bursting train has settings (spikes in a burst, gap). A mix of trains: one run with a train on every spike port at once.
    The noisy current can be an Ornstein-Uhlenbeck current (kind and correlation time).
    NEXT: synaptic noise (see
    the risks in `OPEN_QUESTIONS.md`). The panel estimates the time of a run before it is made. The whole run has a time limit (setting, 150 s). A long figure has a time limit (setting) and ends with
    the points it has; the next Run goes on from them.
