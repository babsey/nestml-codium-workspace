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

## Characterisation tab (`model/characterise/`, `ui/src/characterisation-*.ts`)
- The worker (own process per call) generates NESTML's Python code and imports it there only, never in the server. `experiments.py` needs only `S_`, `P_`, `B_`, `step`, `handle`, `get_*`, `emit_spike`: test it with a fake neuron (`tests/test_characterise_*.py`, shared fake neuron in `characterise_support.py`); a few tests run real NESTML (slow).
- State of a numerically solved model is in `S_.ode_state` (read it through the getters, in class order); `..__X__..` and `..__d` are the solver's own. A failure in the generated code is `cannot_simulate`, not `internal`.
- Finished runs are files `<workspace>/.characterisation/<sha256>.json` (`store.py`); the panel shows the stored run first (`restore`) and runs by itself only after a model switch once charts were asked for.
- Charts are drawn at the measured panel width (`ResizeObserver`): in e2e wait until the svg `viewBox` width equals its box width before measuring, and wait for the status text ("stored run") instead of counting sections (the old model's charts are still there for a moment).
- A closed figure is never asked for (`openParts()`); `window.__charDone` in e2e means "the open figures have their plots". A click on a group title is handled a moment later: wait for the request (`started(action)`) before `idle()`, which can be true before the run begins. A helper that opens a group's ancestors (`setting`) opens a closed figure: type into closed ones with `evaluate`.
- A part of a characterisation is kept under its own key (`PART_KEYS` in `options.py`): a new setting goes into the parts that use it, or a change of it serves a stale part. In e2e a typed setting (`setting(label, value)`, Enter) starts a run by itself once charts are drawn: use `{ settle: true }` to wait for it, and set slow settings on a page where nothing is drawn yet (a reload).
- A part kept in a file is keyed with the NESTML version too (`version.py`): a test with a fake interpreter and a store passes `nestml=VERSION` (`tests/characterise_support.py`).
- `runner.py` (`Characteriser`) coordinates: the slots and the stream of events; the parts that were made before are `part_cache.py` (`PartCache`: `key`, `lookup`, `keep`, memory then files). The worker process loop is `worker_process.py` (`worker_events`: start, request, read, timer, retry once after a signal), `RunStream`, `kill` and `verdict` are `run_stream.py`, and the folders of generated code are `generated.py` (`GeneratedCode`). Tests that fake the process use a `fake_python` script and `Characteriser(python=...)`.
- Runs are limited by `Slots` (`slots.py`): `workers` at once and never two of one text; a test of a waiting run uses two different texts with one worker, or the same text with two.
- The run is a stream of events (NDJSON): `RunStream.cancel()` kills the worker, and `RunResponse` (`api.py`) must close the run when the response ends, or a client that went away leaves the lock held. Test cancelling with fake workers (`fake_python`: a shell script that sleeps), see `tests/test_characterise_stream.py`.
- The tab's figures are persistent `<details>` groups with their own settings (`characterisation-groups.ts`): never recreate their fields in a draw (they would lose their values), and in e2e open a group and its Settings before `fill` (`setting(label, value)`) and wait for the `toggle` write before a reload.
- The e2e scenarios `characterisation` and `diagram` are a sequence of stage files (`e2e/characterisation-*.mjs`, `e2e/diagram-*.mjs`) on one page: the first stage makes the page and the helpers, and what a later stage needs goes through the context `c` (`Object.assign(c, {...})` at the end of the stage that made it, `const {...} = c` at the start of the one that uses it). A stage that returns early must set `c.page` first. Keep each file under 400 lines.
- `pnpm e2e characterisation` uses real NESTML and takes about 1-2 min (stages: run, width, changes, screen, stored, stop, limit, groups). It finds the settings fields by `aria-label` (label and unit): renaming a label in `characterisation-model.ts` `SETTINGS` breaks it.
- Each chart is wrapped with SVG and CSV buttons by `Groups.show` (`characterisation-export.ts`): selectors on `svg.ch-chart` still work, but its parent is `.ch-chart-wrap`. The CSV comes from `SPECS`, so a new chart gets `name` on its lines.
- The onset current comes from `onset.py` (runs), not only from `rheobase` (the first guess). A change of what a kept part holds needs `ENGINE` in `version.py` raised, or old files are served. A fake neuron for the onset must fire above a current and not below it.
- The figures are drawn in `characterisation-view.ts` (train, sweep, f-I curve, the whole result), `characterisation-currents.ts` (pulse, ramp, noise) and `characterisation-parts.ts` (what they share): keep each under 400 lines, a new figure that injects a current goes in the middle one, the parameter screen is in `characterisation-screen.ts` (engine: `screen.py`), the setting fields are in `characterisation-form.ts`.
- A new figure (part) touches about 25 places (the screen shows a part that is one event, and its settings that are words): the checklist is in `THINGS_TO_KNOW.md` ("The current ramp"). The section order is the group order, so UI tests that index `renderResult(...)[n]` and the e2e lists (`requests()`, `waited()`, the titles) shift; raise `ENGINE`.
- A new e2e check that clicks or measures after a redraw must wait for the redraw (`boxOf`, `waitFor`, `settle`): two flakes (delete-folder, diagram box) were clicks on an element that a redraw had replaced.
- The figures are in views (Synapse, Stimuli, Parameters: `characterisation-views.ts`); only the shown view is made, so an e2e check on a figure calls `show(part)` first (`view(name)`), and a result is whole only after all three views were shown.
- A setting has a `kind` in `SETTINGS` (`number`, `text` with a datalist, `choice` as a `<select>`, `numeric` choices sent as numbers): `setting(label, value)` in e2e types into inputs only, so a choice is set with `selectOption` on `select[aria-label=...]` and then `__charDone`. The `aria-label` carries the unit (`Time limit of a figure (s)`), and the order of fields in a group is the order in `SETTINGS`.
- The real neuron is fast (about 60 points of 2 s in 4 s): a test of the time limit (`part_budget`, least 5 s) makes the work bigger (time step 0.02 ms), and Python tests use a fake clock (`Budget(limit, clock)`).
- The Run bar (`.ch-bar`) is `position: sticky; top: -8px` (the panel's padding): keep it that way, `top: 0` leaves a strip of charts above it.
- Do not run `prettier --write` on the Markdown files: it reflows them (it broke the lists in `PLAN.md`); the format check covers code and CSS only.

## Diagram tab (`ui/src/diagram-*.ts`)
- Split off uses fixed columns (`diagram-columns.ts`, `Diagram.columns`): inputs+params | equations | state | handlers+update | output. Split on uses dagre plus `placeFree`. Dagre edge paths are not used: every arrow is routed in `diagram-routes.ts`.
- Block rows keep the ids the boxes have in Split mode (`in:X`, `eq:X`, `up:k`, `param:X`, ...). Edges end at row ids, so use `owners()` to find the box.
- Test for a block with `node.rows`, not `kind === "block"`: input, state, params and output blocks have their own kinds. `.dg-node rect` sets `--dg-fill` per rect, so set block frame colours directly.
- Keep `diagram-view.ts` under 400 lines. In e2e, dragging a box beyond the drawing's bounds makes Fit re-fit mid-drag: drag inside the bounds.
- Keep the toolbar's height constant: it once wrapped when "Reset layout" appeared and moved the stage by 17 px mid-drag.
- A layout rule change needs the tests that encode it updated (`test/diagram-layout*.test.ts`, `e2e/diagram-*.mjs` counts and dark-theme row counts) and `THINGS_TO_KNOW.md`.
- Prettier reformats lines: re-read the current text before a scripted edit.
- e2e: Playwright `innerText` applies CSS `text-transform` (an uppercase heading reads "PARAMETERS"); compare with `textContent`. Run one scenario with `pnpm e2e <name>` while iterating.
- The status text and the check summaries (`#status`, `#findings-pill`, `#generation-pill`) live in the status bar under the editor (`#statusbar`), not in the header. The line never shows a model name or version; `#status[data-model]` holds "<id> v<N>" (or the deleted file) for e2e to wait on.
