# Things to know

Facts that cost time to find out. Read before changing the validator, the API or the MCP server.

## pynestml

- **Initialise predefined symbols first.** Call `init_predefined()` (units, types, functions, variables) and
  `SymbolTable.initialize_symbol_table(ASTSourceLocation(0, 0, 0, 0))` before parsing. Without it, `mV` is an
  "unknown type or unit" and parsing a valid model ends in `RecursionError`. See `model/validate/worker.py`.
- **It prints its log to stdout.** That would corrupt the worker's JSON result, so the worker points
  `sys.stdout` at stderr while it runs and writes the result to the real stdout at the end.
- **The Logger and symbol tables are global.** Messages accumulate across files in one process, so every check
  re-initialises them (`SymbolTable.initialize_symbol_table`, `init_predefined`, `Logger.init_logger`). That reset
  is what makes a reused process safe: a test checks the warm worker gives exactly the findings of a fresh one,
  in any order.
- **Two ways to run the validator.** `model/validate/checker.py::check_code` starts a fresh process per check (about
  2 s; the reference, used by `test_validate.py`). `model/validate/warm.py::WarmValidator` (used by `WorkbenchCore`)
  keeps one `worker --serve` process: one JSON line in, one JSON line out, `{"ready": true}` first.
- **What costs time** (small model, warm): about 0.5 s of pynestml work per check. Importing pynestml is another
  1.1-1.3 s, which only the first check of a worker pays (the CLI pre-warms in the background at startup). Log
  level (INFO vs WARNING) makes no difference.
- **WarmValidator safety:** one request at a time (a lock); a 60 s hard timeout kills the worker; a crash, a
  timeout or a pynestml exception discards the worker so the next check starts clean (a worker that died while
  idle is replaced and the check retried once); the worker is recycled after 500 requests; failures are findings
  (`NML_INTERNAL`, `NML_TIMEOUT`) and are never cached; the worker exits by itself when its parent ends (stdin
  closes), and a `weakref.finalize` stops it when the validator is garbage collected.
- **The HTTP check runs in a thread** (`run_in_threadpool`), so a 0.5-1.5 s check no longer stops the server from
  answering other requests; the validator's lock keeps the worker single-file.
- **Result cache:** keyed on the SHA-256 of the code, 128 entries, in memory, per `WorkbenchCore`.
- **Message shape:** `Logger.get_messages()` yields `(artifact, node, level, code, location, text)`.
  Syntax errors have `code=None`, which we report as `NML_SYNTAX`; other codes use the enum name, for
  example `SYMBOL_NOT_RESOLVED`. `location` is an `ASTSourceLocation`; predefined or "added" positions have no
  usable line and are reported without one.
- **`parse_file` needs a file**, so the worker writes the code to a temp file and deletes it afterwards.
- **Read `Logger.get_log()`, not `Logger.get_messages()`.** `get_log()` is the documented map id -> `(artifact,
node, level, code, position, message)` in every NESTML we tried (8.2 to 9.0.1). `get_messages()` with no
  arguments returns that same map in 8.2 (unpacking its items raised "cannot unpack non-iterable int" and broke
  the validator completely) but a list of tuples from 8.3 on. The supported floor is now 9.0, but `get_log()` stays:
  it is the documented call, and `findings_from_log` is unit-tested with fabricated entries, so a change of shape
  cannot regress unnoticed on the newest version only.
- **Test against the package, across NESTML versions:** `packages/nestml-codium/scripts/test-nestml-versions.sh [VERSION ...]` (default
  `9.0.0 9.0.1`) builds both wheels, makes a clean venv per NESTML version, installs the wheels (not the source tree)
  and runs the whole suite (135 tests, about 2 minutes for both). Pass other versions as arguments, for example a
  newly released one. That kind of run found the 8.2.0 break above, which the repo's own single environment could
  never show. The installer enforces the floor: `uv pip install <wheel> NESTML==8.3.0` fails to resolve.
- **Simulation tests** (`tests/test_example_simulation.py`) generate Python code from the example with NESTML's
  `python_standalone` target and check the physics: a weight-1 spike adds exactly 1 mV, the membrane leaks with
  tau_m, the threshold gives one spike and a reset, the refractory period lasts about refr_T and discards spikes.
  Against the first, broken version of the example 7 of the 8 fail. They run in about 3 s and need no compiler.
- **The code generation check** (`model/validate/generation.py` + `model/validate/generate_worker.py`): a fresh process per call
  runs `generate_python_standalone_target` on the code in a temporary folder and classifies the outcome with the pure
  function `classify`: `generated` (every `model <name>` produced `<name>.py` and nothing raised), `model_errors`
  (NESTML logged at least one ERROR), `inconclusive` (no code and no logged error, i.e. the Python target crashed),
  plus `timeout` / `internal` when the check itself failed. The rule "no logged error means inconclusive, not a model
  error" comes from measuring all 40 official models first: the 15 that fail (all 10 synapses, 5 neurons) had zero
  logged errors, and the 25 that generate also had zero, so a logged ERROR is a reliable sign of a real model problem.
  Findings come from `Logger.get_log()` through the same `findings_from_log`, so positions match the live check
  (a syntax error is reported at the same line and column by both).
- Process handling: `Popen(start_new_session=True)`, killed with `os.killpg` on timeout (a test proves a child the
  worker started is gone, not only the shell); one run at a time (`_run_lock`); a second caller with the same text
  waits and is answered from the cache; only deterministic verdicts are cached. Tests use real NESTML for
  generated / unit error / unsupported expression / syntax error, and a fake shell-script "interpreter" for
  timeouts, crashes and garbled output, so those failure paths run without NESTML.
- **The generation tests were mutation-checked** (18 deliberate breakages, each restored byte for byte, each run
  against the relevant tests): a target crash called a model error, "generated" ignoring a raised exception, the model
  name never matching, the timeout killing only the shell, failures being cached, the cache never answering, no lock,
  a worker's exit status ignored, an unguarded HTTP route, the MCP either/or check removed, the environment section
  dropped, errors sorted under warnings, the "No findings." placeholder while running, the inconclusive tone,
  a late result not announced, messages rendered as HTML, the stale-text note dropped, and (in the browser) the
  ordering and the late announcement. All were caught by the intended tests. Two lessons: without the process-group
  kill the timeout handler itself hung for about a minute (it waited on the orphaned child's pipe), so that kill is
  what makes the timeout real; and a browser wait that times out used to abort the whole run with an unreadable
  exception, so the e2e waits now report a failed check instead.
- The MCP SDK runs synchronous tools in a worker thread (`anyio.to_thread.run_sync`), so a long generation does not
  block the server. The HTTP route waits in `run_in_threadpool`.
- **Editor UI** (`ui/src/generation.ts`, `dom.ts`): a "Check generation" button at the top of the Python panel opens a dialog. Errors are
  listed first (`sortBySeverity`): sorted by position alone, NESTML's three warnings at line 1 pushed the real error
  off the bottom of the list. A result that arrives after the dialog was closed goes to the status line. Seen only by
  looking at screenshots: that ordering, and "No findings." wrongly shown while the check was still running.
- **Hidden info messages matter.** The worker drops INFO messages, except `unit_factor()` promotes "Implicit
  magnitude conversion ... with factor F" (F != 1) to the warning `IMPLICIT_UNIT_FACTOR`. Why: the first
  `iaf_psc_delta` example had `V_m += spikes * 1 mV * ms`; a spike port carries the unit 1/s, so that is a jump of
  `1e-6` mV, and the only hint was that info message. Plain "Implicit casting from compatible type" messages are
  everywhere in the official models (dozens in `hill_tononi`, `hh_moto_5ht`) and stay hidden.
- **Check a model's behaviour without compiling NEST.** NESTML's pure-Python target runs anywhere:
  `from pynestml.frontend.pynestml_frontend import generate_python_standalone_target`, then
  `generate_python_standalone_target(input_path=dir_with_one_nestml_file, target_path=out_dir)`. The output is a
  package (import it as one: it uses relative imports) with a class `Neuron_<model>`; drive it with
  `neuron.handle(t, weight, "<port>")` and `neuron.step(t, dt)`, set `neuron.emit_spike = lambda origin: ...` to
  collect output spikes, read `get_V_m()`. This is how the example was compared against NESTML's own
  `iaf_psc_delta_neuron` (same V_m trace and spike times) and how two real bugs in it were found: the spike jump
  was `1e-6` mV instead of 1 mV and the refractory countdown ran 1000x too fast. A spike port is in 1/s, so write
  the jump as `spikes * 1 mV * s`; write a timer ODE as `refr_t' = -1`, not `-1000 ms / s` (the docs page prints that
  form, the real source does not).

## Workspace

- Layout: `<root>/<id>/<id>_v<N>.nestml`. Versions are never overwritten.
- Saving is crash-safe and race-safe: `_publish_exclusive` writes `.part-<uuid>` and hard-links it to the final name
  (atomic, fails with `FileExistsError` if taken). On `FileExistsError` the save moves on to the next number
  without re-scanning the directory, so concurrent writers always make progress (a first version that
  re-scanned each time gave up under 8 processes writing back to back). With `base_version` the same race ends
  in a `ConflictError` instead. Stray `.part-*` files are never matched by `versions()`.
- The race tests simulate a stale directory read and run threads; `race.py`-style multi-process stress was run
  by hand (8 processes x 10 saves: no errors, all 80 versions distinct and complete).
- Default root: `$NESTML_WORKSPACE_DIR`, else `$XDG_DATA_HOME` or `~/.local/share`, plus
  `nestml-codium/models`. The CLI and the MCP server share it, which is how an MCP-saved model shows up in
  the editor.
- Ids are validated against `^[A-Za-z][A-Za-z0-9_]{0,63}$`, which also blocks path traversal.
- `base_version` is the version you edited from; if it is not the latest, the save is refused with a unified
  diff (HTTP 409 / MCP tool error that includes the diff).

## HTTP API

- Every route goes through `guarded()`: Host must be `127.0.0.1:<port>` or `localhost:<port>`, Origin (if
  sent) must match, and the token must arrive as `Authorization: Bearer ...` or `?t=`.
- Responses use one envelope: `{ok: true, data}` or `{ok: false, kind, message}` where kind is
  `conflict` (409), `invalid` (400), `unauthorized` (401) or `forbidden` (403).
- Static files are served from `workbench/static/` and are not behind the token; only `/api/*` is.
- **The page keeps the token and takes it out of the address** (`ui/src/token.ts`, called first in `main.ts`): the link with `?t=` is
  needed once. The token goes into `localStorage` (`nestml-token`; `sessionStorage` when that is blocked) and `history.replaceState`
  removes `t` from the address, keeping the path and the other parts; when the browser keeps nothing it stays in the address, so a
  reload works. A later visit of the plain address (also in a new tab) uses the kept one. A token from a link always wins over the kept
  one. The server makes a **new token at every start**: a kept old one is refused (401), the page forgets it (only if it is still the
  kept one) and says to open the newly printed link. It is kept per origin (host and port), on this computer only.
- **Restart the server after updating the code.** The page (`static/`) is read from disk on every request, but the
  API routes live in the running Python process. A page newer than its server gets "Not Found" for routes the
  server does not know yet. Restart `nestml-codium`, and for the link from `edit_model` restart the MCP server
  (reconnect it in the client). Unknown `/api/...` paths now answer a JSON 404 that says this.
- The CLI prints the full link on start. When running it detached, set `PYTHONUNBUFFERED=1` or the link
  stays in the buffer.

- `POST /api/characterisation` `{code, options}`: the figures of the characterisation tab (the NESTML model pages and more) for the model text
  (synaptic response, response to a current pulse, f-I curve). Slow (generates code, then simulates): own process per
  call (`model/characterise/`), two at a time (one for each model text), timeout 150 s (the setting `run_budget`), cached by code and options. `options` is checked and limited
  (`options.py`, a 400 for a bad one). `POST /api/characterisation/stream` is the same run as a stream of events (see "The parts come one at a time"); `POST /api/characterisation/stored` (same body) only looks for a result that an
  earlier run left in a file and answers it, or `null`: it never starts a run. Answers `verdict` `ok` (with `psp`, `pulse`, `fi`, `variables`, `threshold`,
  `current`, `notes`), `model_errors`, `cannot_simulate`, `timeout` or `internal`.

## MCP server

- SDK v2 hides exceptions from clients (a bare "Error executing tool X"). `guards.py` converts
  `ValueError` and `ConflictError` into `ToolError` so the model sees the real message. Any new tool must use
  `@tool_guard`, and any new resource `@resource_guard`.
- Tools that return a list come back as one content block per item, not one JSON array. Tests parse each
  block.
- `edit_model` starts the editor in a background thread on a random free port with its own token, the first
  time it is called.
- Tests drive the server through `mcp.Client(server)` in memory; there is no process or network involved.

## UI

- **Layout (as in nest-codium).** `index.html` is a header (brand, icon toolbar in groups: file, undo/redo, versions,
  compare, generation) over a grid: activity bar, explorer (`#left-panel`: models or library), bar, editor (tabs above
  it), bar, and the right panel with its own icon bar at the right edge. `layout.ts` (activity bar, `Resizer`: drag,
  arrow keys, double click resets; sizes in localStorage), `version-bar.ts` + `menus.ts` + `compare.ts` (versions menu,
  compare menu, undo/redo), `library-panel.ts`, `dialogs.ts` (Open…, Library…), `icons.ts` (buttons carry `data-icon`).
  Styles: `layout.css` (frame), `side-panel.css` (right panel), `tabs.css` (tabs above the editor).
  An old version opens **read-only** until "Edit as new version".
- **Save and New version (as in nest-codium).** **Save** (`#save`, Ctrl+S) _rewrites the newest version in place_; it is
  off while nothing changed (`save-state.ts`), and off on an old version. **New version** (`#new-version`) saves the
  text as the next version, with or without edits. A model that was never saved (New, library) saves as version 1.
  An old version edited as a new one is saved as the next version, never over the newest. The page sends
  `overwrite: true` and `base_hash` (the hash of the text it loaded, `core/workspace.py` `text_hash`); the server
  refuses (409 with a diff, `Workspace.overwrite`) when a newer version exists or the file is not that text any more.
  Before a rewrite it keeps the last ten texts in `<model>/.history/v<N>/` (no UI to restore them yet). The MCP tool
  `save_model` still only creates new versions: an agent never overwrites. Deleted versions and models are moved to
  `<workspace>/.trash/` (a deleted version's number is not reused: `<model>/.floor`).
- **Right panel.** `side-tabs.ts`: icon tabs (Findings, Parameters) in a bar at the right edge; a click on the open tab
  closes the panel to its bar, a click on a tab of a closed panel opens it. `dock.ts`: three icons put the panel at the
  right, at the bottom or "auto" by page width (<1100 px: bottom; <=800 px always bottom); the bottom panel resizes by
  height. **Findings** is a summary line (`2 errors · 1 warning`) over a card per finding (`CODE · line L:C — message`).
  **Parameters** (`parameters-model.ts`, `parameters-panel.ts`) lists the `parameters` block like nest-codium's
  parameter editor: a number written plainly (`-70 mV`, `3`) is a number input with its unit and, while the row has
  focus and the panel is wider than 450 px, a slider; each change rewrites that one line in the editor (unit, `@`
  decorator and comment stay). An expression, a boolean or a line that declares several names is only shown.
- **Diagram tab.** The third tab of the right panel draws the workflow of the model: input ports -> equations
  (inlines, then the ODEs that read them) -> update steps -> output, with the state and the parameters next to what
  reads them. Built from the text only: `model-structure.ts` (blocks, equations, update steps), `diagram-model.ts` (the
  graph: every kernel, inline expression and ODE is a box of its own, and an arrow runs wherever a box uses a name another
  one defines, e.g. a kernel into the inline that convolves with it (`convolve`), an inline into the ODE, `integrate_odes()` fed by
  the ODEs and writing their variables into the state, assignments written back to the state, `onCondition`/`onReceive`
  blocks reading state and parameters, `emit_spike()` into the output). **Blocks:** with Split off, the inputs, the equations, the state, the parameters, the `update` block and each
  `onCondition`/`onReceive` handler are ONE box each (`blk:input`, `blk:equations`, `blk:state`, `blk:params`,
  `blk:update`, `blk:rx<i>`): a title (`input:`, ...) and a row for each line as written, nested by indentation (80 rows at
  most, then "... n more lines"), sized in `diagram-geometry.ts`. The ids of the rows are the ids the boxes have in Split
  mode (`in:X`, `kernel:X`, `eq:X`, `state:X`, `param:X`, `up:k`, `rx:i:k`), so an arrow ends at the row it concerns
  (`integrate_odes()` takes the ODEs in and moves state variables, `emit_spike()` leaves by the output, a header row
  hangs what the whole `if` uses and writes); `owners()` maps a row to its block, arrows inside one block are not drawn.
  **Port rule (Split on or off):** an arrow ENTERS a box by its left side (at the height of the row in a block) because
  the box reads a variable another box defines (a right-hand side), and LEAVES it by its right side because it defines a
  variable others need (a left-hand side), whatever side the other box is on. `port()` in `diagram-routes.ts`; all arrows
  are routed there (cubic curves), also after a box was moved by hand; the dagre edge paths are no longer used.
  Colours: input/output blue, equations yellow-green, state mint, parameters yellow, update orange, handlers cyan
  (kernel pink in Split); `emit_spike()` is a row like the others. **Split off: fixed columns** (`diagram-columns.ts`, `Diagram.columns`), left to right: inputs and parameters (one under
  the other) | equations | state | `onCondition`/`onReceive` handlers and the update block (stacked) | outputs. An empty
  column takes no room; blocks in a column keep the order of the text; the arrows are curves from the right side of
  one block to the left side of another (this is also why Left-right has no effect with Split off). **Split on:** the
  layers of the flow with dagre (top-down or left-right, inputs first and outputs last, equations before the update
  block by `Diagram.constraints`); there the **parameters are bound to no port rule**: each goes to the nearest free spot to the box that needs it
  (a box with lines, the update block or a handler, is preferred as that box), also beside a single-line box, and its
  arrows leave by the face that looks at that box (`loose()`/`facing()` in `diagram-routes.ts`). **Left to right:** a parameter is first attached to the LEFT port of its box when there is room there (a column of parameters,
  one under the other: its arrow leaves by its right side and enters by the left side of the box); when there is no room,
  to the top or bottom port of the box (`attach()` in `placeFree`, the faces in `diagram-routes.ts`). In a left-to-right flow
  the state hangs BELOW the box it belongs to and its arrows leave and enter by the top or bottom of the variable and of
  the box (`attached()`; a line of a block keeps its side); top-down, the state
  goes next to what uses it (`placeFree`). A box of a single line of code (Split on) takes
  its ports from the direction: top-down, in by the top and out by the bottom; left-to-right, in by the left side and
  out by the right side (`Layout.direction`, `port()`); a block always uses the sides. The output is a block `output:`
  (Split off) or a code box. The **Details** button (localStorage) shows the inputs, state and parameters with their
  types and values, or only their names (`DiagramOptions.details`). Clicking a title or row goes to its line.
  The **Split** button (kept in localStorage) draws one box per input, kernel, inline, ODE, state variable and parameter
  instead (each is a **code-style box**: its line as written, in the code font, as wide as the line, cut at 60 characters,
  a click goes to the whole line; the diagram has no tooltips: `DNode.code`; this goes for inputs, kernels, inlines, ODEs, state variables and parameters), with an arrow from each variable to what uses or writes it (never labelled with names). Inputs sit to the
  left, outputs to the right. Copy Mermaid exports blocks as subgraphs. Blocks are dragged and nudged (Alt+arrow with
  the title focused). Edges outside the boxes count towards the drawing's extent (`originX/originY`).
  A click or Enter on a box goes to its line. The panel widens while the tab is shown
  (`diagram.css`, `diagram-open` on main) and the drawing refreshes 250 ms after an edit. The drawing is on a stage
  that can be **dragged and zoomed** (`diagram-viewport.ts`): drag to move, wheel or two-finger pinch to zoom around the
  pointer, `+` `-` `0` and Shift+arrows with the stage focused, `-`/`+`/Fit/100% buttons, a double click on the background
  fits. It opens fitted; once the user moves or zooms, edits keep that view until Fit.
- **Layout (dagre) and Mermaid.** `diagram-layout.ts` hands the **flow** (inputs, kernels, equations, update steps,
  the output) to dagre (`@dagrejs/dagre`, the layered layout engine Mermaid's flowcharts use): it ranks the boxes along the
  data flow, orders each rank to cross few arrows, and routes every arrow around the boxes in between (`smooth` turns its
  points into a curve). Top-down is the default; the **Left-right** button turns it sideways (kept in localStorage).
  **The rule: inputs first (left or top), outputs last.** Two invisible boxes see to it (`anchorEnds`): a start with a
  heavy tie to each input, an end with a heavy tie from each output, and light ties to the boxes of the flow that have
  nothing before or after them (only those: a tie to every box makes long edges, and every long edge makes room for
  itself in each rank it crosses). **The state and the parameters are free of that rule and of the flow order**: they are
  not in the layered layout at all. Each is put afterwards in the free spot nearest to the user of it that is nearest the
  middle of all its users, beside it (`placeFree`; a spot is free when no box and no frame is in the way, beside is
  nearer than above), and its arrows are short sideways curves (`route`). (dagre cannot put a box in the rank of the box
  it feeds: `minlen: 0` crashes it.) **Copy Mermaid** puts the diagram on the clipboard as Mermaid flowchart text
  (`diagram-mermaid.ts`; labels are escaped so they cannot break out of their quotes). Mermaid itself is not used to
  draw: it is large and its SVG is not interactive; dagre costs about 45 kB of the bundle.
- **Moving boxes.** A drag that starts on a box moves it and its arrows follow (`routeEdges` in `diagram-routes.ts`
  routes the arrows at a moved box again, geometrically, as it does for the state and the parameters; the others keep
  the path dagre found). Alt+arrow moves the
  focused box (Shift: four steps); "Reset layout" puts every box back. Moved boxes are remembered while the same model is
  open (edits keep them; another model, or a change of direction, clears them) and are not saved anywhere.
- **Model name, state and titles.** The model-name input (`#model-id`) is at the top of the Parameters tab, not in the
  header; Save refuses a name the server would refuse (`model-state.ts` `MODEL_ID`). The Parameters tab has a section "Parameters" and one
  "State" (the initial values of the `state` block, edited the same way: `stateRows`), and no title with the name and
  version; the browser tab title is `<name> v<N>` (`<name> (not saved)` for a model that has no version yet). The model list
  is a tree like nest-codium's script list (`model-list.ts`): a folder per model (chevron, name, and when it is closed `vN` and the state icon of its
  newest version; an open folder shows neither, its files do, and `data-latest` keeps the number for tests) that opens to its versions as files `<id>_v<N>.nestml`. A folder only opens and closes; a file opens
  that version. Up/Down/Left/Right move around. The states: **validated** (it passed the check when saved), **draft**
  (errors, or never checked), **sealed** (an older version: read-only history). There is no remove (bin) as in
  nest-codium: nestml has no delete. `POST /api/save` runs the check after saving and `/api/models` carries
  `validated`; the flag lives in server memory, so after a restart every newest version is a draft until saved again.
  "Check generation" is a button with an icon and text (`#generation`, named by `aria-label`; it pulses while a check runs) at the top of the
  Python panel: it is in `index.html` and `PythonPanel` moves it into its bar (`host.tools`), so `GenerationDialog` finds it by id as before.
- **Router and tabs (as in nest-codium).** The URL path is the route: `/<model>/` is the latest version,
  `/<model>/<version>/` an older one (read-only), `/` no model; `?t=<token>` is taken out (see HTTP API). The server answers those paths with
  the page itself (`static_files.py`: one or two segments without a dot; anything file-like stays a 404). Old
  `/?model=&version=` links still work and are rewritten. `navigation.ts` pushes a history entry on every change the
  user makes, so the back button works; `documents.ts` loads what the route says. Open models are tabs
  (`open-tabs.ts`, `tab-controller.ts`, `tabs-strip.ts`; kept in localStorage as `nestml-codium-tabs`): leaving a
  model with unsaved text keeps the text in its tab (a dot) and it returns with the tab; closing a tab with unsaved
  text asks; the middle button and Delete close; "close others" keeps the one on the screen. Opening another
  _version_ of the same model with unsaved text, or a library model or New, still asks "Discard unsaved changes?".
  A model that was never saved has no tab and no route (`/`).
- Source in `packages/nestml-codium/ui/`; `pnpm build` writes the bundle to
  `src/nestml_codium/workbench/static/`, which is committed so Python users need no Node.
- pnpm reports "Ignored build scripts: esbuild"; the build still works, so ignore it.
- **Findings UI** is split so most of it is testable without a browser: `ui/src/findings-model.ts` (pure: sort,
  counts, wording, filter, `wordRange`) and `ui/src/findings-panel.ts` (DOM only; `main.ts` just feeds it
  `setChecking` / `setFindings` / `setFailed`). The panel keeps the previous list while a new check runs, shows
  dashes instead of counts whenever there is no valid result (before the first check and after a failure, so it
  never claims "0 problems" for unchecked code), and ignores a result if the text changed meanwhile (another
  check is already due). The server's column is 0-based; the panel shows column + 1, the editor marks the whole
  identifier at that column (`wordRange`).
- **Testing the UI.** `pnpm test` runs vitest; `findings-panel.test.ts` runs in jsdom (`// @vitest-environment
jsdom` at the top of the file) and checks real DOM behaviour, including that messages are rendered as text and
  never as HTML. I also mutation-checked the tests (rendering messages as HTML and showing a 0-based column each
  made tests fail). jsdom cannot show layout or colours.
- **Browser tests: `pnpm e2e`** (in `packages/nestml-codium/ui`; `pnpm e2e dialogs|findings|generation|layout|theme` runs one part).
  It starts its own `uv run nestml-codium` on a free port with temporary workspace and library folders (removed
  afterwards), opens the real page in headless Chromium through `playwright-core`, and takes about 25 s for 95
  checks. `e2e/lib.mjs` has the helpers, `dialogs.mjs` / `findings.mjs` / `generation.mjs` / `theme.mjs` the scenarios. Order matters:
  `dialogs` runs first because it expects an empty workspace and library. Chromium: `$NESTML_E2E_CHROMIUM`, else the
  newest one in `~/.cache/ms-playwright` (get one with `npx playwright-core install chromium`). Exit code 0 all
  passed, 1 a check failed, 2 it could not run (no browser, server did not start). The browser logs the
  deliberate 409 (stale save) and aborted request as console errors; those are ignored by name in the scenarios.
- **Write a browser check so it waits for what it asserts.** The page updates in steps: after a save the status line
  says "saved ..." first and a request of its own refreshes the model list afterwards, so waiting for the status and
  then reading the list raced with that request and failed now and then on a busy machine ("Ctrl+S saves version 2 and
  the list updates"). Use `modelListShows(page, "alpha (v2)")` from `e2e/lib.mjs`, or another wait on the thing itself.
  The `dialogs` scenario delays every `/api/models` answer by 250 ms on purpose, so a check that reads the list too
  early fails every time, and not once in ten runs. With that and the fix the whole suite passed four times under full
  CPU load (load average 11 on 8 cores; it takes twice as long then).
  The tests were mutation-checked: removing the unsaved-changes confirmation, un-reversing the version list and
  removing the caret rule each made the matching checks fail (the first one visibly lost the user's edits).
  Handy facts: CodeMirror's selection is readable from the DOM (`getSelection()`, `.cm-activeLine`; there is no
  `cmView.view` handle in this version); type text with `keyboard.insertText` (typing newlines triggers
  auto-indent); the Chrome flag `--force-dark-mode` and Playwright's `colorScheme: "dark"` both show dark mode.
- **`packages/nestml-codium/scripts/check-all.sh`** runs every check and prints a summary (quick: ruff lint and format, the Python tests,
  `pnpm check`, and `pnpm build:check`; `--e2e` adds the browser tests, `--matrix` the NESTML version matrix, `--all`
  both). It does not stop at the first failure, so one run lists everything that is wrong, and it exits 1 if
  anything failed. Tested by breaking two things at once (an unused import and a UI change without a rebuild): both
  steps failed, named, and the unrelated steps still ran. A missing `pnpm` or `node_modules` is a failed step with a
  message, not a silent skip.
- **`pnpm build:check`** (`node build.mjs --check`) builds the UI into a temporary folder and compares it with the
  committed bundle in `workbench/static/`; it fails if the UI source changed without a rebuild. esbuild's output is
  deterministic, so any difference is real. Before this nothing noticed a forgotten `pnpm build`.
- **Formatting:** the UI uses Prettier with `printWidth: 120` (`pnpm format`; `pnpm check` runs `format:check`), to
  keep the 120-character line limit without hand-wrapping. The favicon is `ui/favicon.png`, the NEST logo
  (192 x 192) that nest-codium uses too: the logo of NEST Desktop (MIT licence, github.com/nest-desktop/nest-desktop).
- The splitters look like nest-codium's: the panel colour with a line at each side (above and below when the panel is docked at the
  bottom), tinted with the accent under the pointer, while resizing and with the keyboard focus (no outline: the tint is the mark).
- Line spacing is nest-codium's: `1.45` for the page (`body`) and `1.55` for the code in the NESTML editor and the Python view (about
  21.7 px a line at 14 px; nest-codium's editor is 13.5 px, so its lines are a little closer). A `font:` shorthand resets the line height,
  so write it in the shorthand (`14px/1.55 ui-monospace, …`).
- The settings of the Characterisation tab are **number inputs** (`characterisation-form.ts`; names are text fields), with the step of
  the setting (`"1"` for whole numbers, `"0.01"` the time step, `"0.1"` the screen factors, `"any"` elsewhere, where an arrow moves by 1).
  A number input says it is empty for text it cannot read: `fieldValue` reads `validity.badInput` as `"?"`, so "… must be a number" is
  still said. An arrow reports a change at every step; those are committed `STEP_DELAY_MS` (400 ms) after the stepping stops (a typed value,
  or Enter, at once; an arrow's `input` event is not an `InputEvent`). jsdom does not model `badInput`: a test sets it.
- The page sets `color-scheme: light dark` (as nest-codium does): the browser's own scrollbars, the arrows of a number input and
  the pop-up menus follow the theme, with no style of ours for them. The right panel (`aside#findings-panel`) is the colour of
  the other panels (`--panel`); a bar that must hide what scrolls under it (`.ch-bar`) has that colour too.
- Theme: the editor's gutter and active line are coloured from the same CSS variables as the rest of the page
  (`#editor .cm-gutters` and friends in `app.css`); without that the gutter stayed light in dark mode.
- **The caret is the browser's native one.** The editor does not use `drawSelection()`, so there are no
  `.cm-cursor` elements; the caret's colour comes from the CSS property `caret-color`, which CodeMirror sets to black
  on `.cm-content` because it does not know our theme is dark. That was a black caret on `#0d1117` (1.11:1, invisible).
  `#editor .cm-content { caret-color: var(--fg); }` fixes it (16:1 dark, 15:1 light). An earlier `.cm-cursor` rule
  did nothing for this reason. If `drawSelection()` is ever added, `.cm-cursor` styling is needed as well.
- **Playwright hides the caret in screenshots by default**; pass `caret: "initial"`. The caret blinks, so to prove it
  is visible take several frames a few hundred ms apart and check that some pixels change strongly between them
  (old: peak change 28/255, new: 208/255).
- Tooltips (hover docs, lint messages, the completion list) are `.cm-tooltip` elements. CodeMirror gives them a
  light grey background of its own, so with the page's light dark-mode text they measured 1.08:1 contrast
  (unreadable). `app.css` now colours them from `--panel`, `--fg` and `--border`; every probed pair is at least
  5.28:1 in both themes. The override must be scoped with `#editor` because CodeMirror injects its styles after
  `app.css` and equal specificity would lose.
- `--accent-fg` is the text colour for anything on an `--accent` background: white on the light theme's dark blue,
  but near-black on dark mode's light blue (white there was 2.53:1: Save button, active filter, selected
  completion). Use it instead of `#fff` for new accent-coloured controls.
- To check contrast, open the page with Playwright's `colorScheme: "dark"` (this works, unlike the Chrome flag),
  trigger each tooltip (hover the underlined word, hover a keyword, type `s` for completion) and compare
  `getComputedStyle` colours, walking up to the first non-transparent ancestor for the background.
- The page names its favicon (`/favicon.png`) so the browser does not request `/favicon.ico` (the server would answer 404,
  which shows up as a console error).
- Findings are rendered with `textContent`, never as HTML, so model text and messages cannot inject markup.
- **The settings dialog** (`ui/src/setup-dialog.ts`, `setup-state.ts`, `workbench/setup.py`, `settings.py`, `settings_edit.py`,
  `fetch_job.py`; `pnpm e2e setup`), as in nest-codium: a button at the right end of the header (its colour is the state: ok, warn,
  error) opens a dialog that is **not modal**. It has a row for the **NESTML engine** (the version, the Python and where that came from,
  the minimum), the **docs** and the **library** (what is fetched, the folder, a button to fetch or fetch again, with the log of the fetch
  while it runs) and the **settings file**, and a form for **the port and the models, library and docs folders for the next start**.
  `GET /api/setup` is the report (`WorkbenchCore.setup_report`; a few seconds when the engine is another Python), `POST /api/setup/settings`
  saves, `POST /api/setup/fetch {what: docs|library}` starts a fetch and `GET /api/setup/fetch/<what>` is its status, polled each second.
  Only `attention` (NESTML cannot be used: not importable, or older than 9.0) opens the dialog by itself, once per tab (`sessionStorage`);
  docs or a library that are not fetched only turn the button to warn. **Where a value comes from**, first match wins: the command line
  (`--port --workspace --library-dir --docs-dir`), the environment (`NESTML_WORKSPACE_DIR`, `NESTML_LIBRARY_DIR`, `NESTML_DOCS_DIR`,
  `NESTML_PYTHON`), the settings file (`$XDG_CONFIG_HOME/nestml/settings.json`, default `~/.config/nestml/`), the default; the dialog says
  which one it was. The docs folder defaults to `docs` beside the library folder. **A page may set only the port (1024 to 65535) and the
  three folders** (`settings_edit`: absolute or `~/`, no `..`, inside the home folder, no hidden folder, an existing folder or one whose
  parent exists); `nestml_python` names a program, so it is refused and edited by hand. The file is replaced atomically with mode 0600,
  and one that is not valid JSON is left alone. A change applies at the next start (`restart_needed`). A fetch runs in a thread, one at a
  time for each kind (a second is a 409), into the folder of the core (never a path from the page), for the release of the NESTML that the
  engine has (`v9.0.1`), and only the two GitHub hosts of `models_fetch.http_get` are asked. **The e2e server has its own
  `XDG_CONFIG_HOME` and docs folder** (`startServer`): a Save in a browser test never touches the real settings file, and no e2e check starts
  a fetch (it would ask GitHub). The port field has `min=1024`, so the browser stops a smaller one before anything is sent.
- **Parameter presets** (`core/presets.py`, `ui/src/presets-bar.ts`, `presets-model.ts`, `parameters-setup.ts`; `pnpm e2e presets`): the
  bar at the top of the Parameters tab has a dropdown of the model's presets, **Save…** and a bin. A preset is a name and the values of the
  **parameters block** (not the state, not an expression: only the numbers the tab can edit), as written (`{"tau_m": "10 ms"}`), in
  `<workspace>/<id>/presets/<name>.json`, so they go with the model, also into `.trash`; a deleted preset is moved there too. Only a saved
  model has them (a new or a library text says "save the model first"), and a read-only old version cannot take one. Choosing a preset writes
  its values into their lines in **one history step of its own** (`isolateHistory`: quick edits are otherwise merged and one undo took more);
  parameters the preset does not name stay, names it has and the model has not are said in the status line. The dropdown shows the preset whose
  values the text has (else "Presets…"); the bin means the one shown or last used. Save… asks for a name (1 to 40 letters, digits, space,
  `_ . -`) and, for one that is taken (a 409 `conflict`), whether to replace it. Routes: `GET /api/presets/<id>`,
  `POST /api/presets/save {id, name, values, overwrite?}`, `POST /api/presets/delete {id, name}`; at most 100 presets of 200 values; a value with a
  new line, `#` or `@` is refused (it goes into a line of code). There is no MCP tool for them.
  **Chips in the Characterisation tab** (`preset-chips.ts`): the presets are chips on a line of their own in the sticky bar with Run (the
  element is in `index.html`, the panel moves it there, `host.tools`), hidden without presets; the chip whose values the text has is
  pressed. A click writes the values (the same one history step) and, when there are figures, runs them again for the new text
  (`CharacterisationPanel.rerun`: it stops a run for the old text); a chip whose values the text already has runs nothing. Saving and
  deleting is the Parameters tab's, which tells the chips to read the list again.
- **The Python tab** (`ui/src/python-panel.ts`, `python-language.ts`, `POST /api/python`, `WorkbenchCore.generated_python`,
  `GenerationChecker.python`; `pnpm e2e python`): the fourth tab of the right activity bar (between Diagram and Characterisation) shows the Python code that NESTML's
  `python_standalone` target generates for the model (the file `<model>.py`, not the files every generated package shares), in a read-only
  CodeMirror view with a small Python highlighter (`highlight-style.ts` is shared with the NESTML editor). It is **the generation of the
  check**: `generate_worker` returns `files` (`{"<name>.py": source}`), the checker caches the whole report by the hash of the text, `check()`
  leaves `files` out and `python()` returns them as `[{name, code}]`, so asking for the code after a check (or the check after the code) costs
  nothing. It takes seconds, so it is made when the tab is shown for a text it was not made for (and when another model is opened while it is
  shown, `Documents.after`; not before the first model has loaded, the editor starts with a template), and by the Refresh button; **typing makes
  nothing**, the status line says "changed since: Refresh". A model NESTML makes no code for (`model_errors`, or the Python target failing:
  `inconclusive`) shows the words of the generation check (`describeReport`) in place of the code. Several models in one text give a file
  list. The docstring that opens a generated file (the NEST licence) starts collapsed like the header of a model; Copy copies the whole file.
  Only the lines on the screen are in the page's DOM (CodeMirror), so a test checks the top of the file. There is no MCP tool for it yet.
- **The header of a model starts collapsed** (`ui/src/header-fold.ts`, `pnpm e2e fold`): the comment lines (`#`) and `"""` docstrings from
  the first line to the first line of code (empty lines allowed between them) are folded from the end of the first line to the end of the
  last one, when a model is loaded into the editor (`Documents.setText`: opening, a new model, the library). It needs 3 lines of header at
  least and a line of code after it (a docstring that is never closed would take the whole model, a text of comments only has nothing to
  show). `headerFold` is the fold gutter (a `›` / `⌄` marker on the first line), CodeMirror's fold keys (Ctrl-Shift-[ and ]) and a
  `foldService` that offers that one range; the text is not changed, so nothing is dirty. Only the load collapses it: after an unfold, or
  an edit, it stays as the person left it. **Folded lines are not in the DOM**: a test that reads `.cm-line` (`docText`) does not see
  them: unfold first (the visible marker is `.cm-foldGutter span[title='Unfold line']`; the gutter also holds a hidden copy of it).
- The CodeMirror `tokenTable` maps our `unit` and `derivative` token names to highlight tags; renaming a
  token in `nestml-language.ts` also means updating the table and the highlight style in `main.ts`.
- Name tooltips: hovering a name that the model declares shows the declaration and its comment (trailing, or the `#` lines right above), also where the
  name is used in `equations`, `update` and so on. `ui/src/declarations.ts` reads the editor text (so unsaved edits count and
  there is no server call); it only reports what is written, never a computed value. It comes before the static
  keyword and function docs, which cannot clash because those names are reserved. Four kinds are read: variables of
  `state`/`parameters`/`internals` (`parameters: tau_m ms = 10 ms`), input ports (`input: I_stim pA <- continuous`),
  kernels (`kernel: K = exp(-t / tau)`, each name of `kernel a, b = ...`, primes dropped) and inline expressions
  (`inline: I pA = ...`, also `recordable inline`); a comment is the trailing one or the `#` lines right above.
  Not covered: the arguments and local variables of functions, and `onReceive` port names; a declaration that
  continues on the next line shows only its first line. Over the 40 library models every `kernel`, `inline` and `<-`
  line is found (806 variables, 110 ports, 52 kernels, 251 inline expressions). `.tip` uses
  `white-space: pre-wrap` for the two lines. Checked in the browser by `pnpm e2e hover`.
- Unit tooltips: hovering one of the offered units shows what it measures and, with a prefix, how it relates to its
  base: `` `mV` = 10^-3 V: a unit of electrical potential``, `` `Hz`: a unit of frequency``. The text is built in
  `model/spec/completions.py` (`_unit_text`) from the spec's `units.dimensions` (where `/` separates several
  quantities, shown with commas) and `units.prefixes`; the spec has no full names ("volt"), so there are none. It is
  served by the same `GET /api/hover` as the other words, and a word with another meaning (`min`, `state`) keeps its
  own text. The page asks for a unit's text only where a unit can stand (`unitCanStandAt`: as a declaration's type,
  after a number, after `*` or `/` with a number or unit before), so `C` in `w = C` is a variable and has no
  tooltip; a name the model declares itself comes first. Checked by `test_completions.py`, the unit tests of
  `completion-context.test.ts` and `pnpm e2e hover`.
- Completion fits the place (`ui/src/completion-context.ts`, `contextAt`): at the start of a line in the model or at
  the top only block names; in `state`/`parameters`/`internals`/`input` nothing where a new name is typed, types and
  units after the name, nothing where `=` is expected, an expression after `=`; after `<-` the signal words; in
  `output` the signal words; in `equations` a type after `inline NAME`, nothing for the name of an `inline` or
  `kernel`; inside `onReceive(` only the model's input ports; in a statement or an expression no units, types or
  block names, except after a number (units and the words `and or step if else`) or after `*` or `/` with a number or
  a unit on its left; nothing inside a comment, a string or a docstring. Ctrl+Space overrides a "nothing". The roles
  of a few words the spec does not tell (the signal words, the words that continue an expression) are constants in
  that module. The editor asks the server only for the kinds that fit: `GET /api/completions?prefix=&types=unit,type`
  (`complete(prefix, limit, types)`; a bad kind is a 400), so the 50-item cap counts what is kept. Checked by
  `test/completion-context.test.ts` (20 cases written as snippets with a `|` for the cursor) and `pnpm e2e completion`.
- Completion of the model's own names: the same scanner (`variableCompletions` in `declarations.ts`) adds the
  declared names that match the typed prefix, case-insensitively, above the language's own words (`boost: 99`); the
  row's detail says what it is (`parameters: ms = 10 ms`, `input: <- spike`, `kernel: = exp(...)`); the type is
  `variable`, `property` for a port and `function` for a kernel. Local, no server call; a name declared twice is
  listed once. Checked by `pnpm e2e completion`.

## Right panel at the bottom
- With the panel docked at the bottom (`dock-bottom` on main) the icon bar becomes a row of tabs **with labels**, above the
  content of the panel (`order: -1` in `side-panel.css`; at the right the bar is icons only, the labels are hidden and the
  title and aria-label name the tab). The dock buttons stay at the end of the row. `pnpm e2e layout` checks both.

## Characterisation tab (`model/characterise/`, `ui/src/characterisation-*.ts`)

- **What it is.** The model pages of the NESTML docs end with a "Characterisation" section: synaptic response, response to
  pulse current injection, f-I curve (NESTML makes them from its own tests, with NEST). The fourth tab of the right panel
  makes the same three for the text on the screen, with the code that NESTML's pure-Python target generates (see "Check a
  model's behaviour without compiling NEST" above): no NEST, no compiler. Run is on demand (about 2-5 s: generating code
  dominates; a simulation of 1 s model time is about 10 ms for a simple neuron), never while typing. The tab says when the
  model has changed since the run.
- **How.** `worker.py` generates the code into a temporary folder, imports `Neuron_<name>` there (never into the server) and
  runs `experiments.py` on it; `experiments.py` needs only what the class offers (`S_`, `P_`, `B_`, `step`, `handle`,
  `get_spiking_input_ports`, `emit_spike`), so `tests/test_characterise_*.py` test it on a fake neuron and with real NESTML.
  Units are not in the generated objects: they are read from the `# type: mV` comments of the generated source, and the
  continuous input ports from the model text.
- **Spike train at a rate** (`train.py`): a Poisson train of `train_rate` Hz (default 200) for `train_duration` ms (500) on each
  spike port, from a seed (`train_seed`, 1; the ports use seed, seed + 1, ...), so the same settings give the same train. The
  spike weight is `train_weight`, or worked out (`auto_weight`): a train of rate r has the mean depolarisation `r * w * A`,
  with A the area under the response to one spike of weight 1 (measured by a run of its own), so the weight that takes the
  neuron to 0.9 of the way to its threshold is `0.9 * gap / (r * A)` (a linear-neuron estimate): the neuron then fires
  now and then, when the train bunches up. The plot has the input spikes as marks along the bottom of the membrane
  potential and the neuron's own spikes along the top; the note counts both and gives the output rate. At most 5000
  spikes of a train. `suite.py` runs everything for a model (it was in `experiments.py`).
- **Rate sweep** (`train.py` `sweep_plan`, `sweep_points`): the output rate against the input rate. For each **excitatory**
  spike port (a port is inhibitory when one spike of weight 1 lowers the membrane potential: the sign of the area under its
  response, `train[].effect`; such a port has a train but is left out of the sweep (no note says so any more), since its spikes can
  never make the neuron fire and its curve would be a line at zero),
  `sweep_points` Poisson trains (default 11) of rates from 0 to `sweep_max` Hz (default twice `train_rate`), each for
  `sweep_duration` ms (1000), all with the weight of that port's train, so the curve shows how the neuron answers a stronger
  drive; each run has a seed of its own (`train_seed + 100 * (port + 1) + k`): the same settings give the same curve. It needs
  no current input. The events are `sweep_plan` and a `sweep_point` for each rate (`sweep[i].outputs` hold `None` until done),
  after the quick figures and before the f-I curve; the plot marks the rate of the spike train above. The output rate is the
  spike count of the run per second, so it is noisy (a run of 1 s has about the square root of the count as its error) and
  saturates at about 1 / (refractory period).
- **The experiments.** Synaptic response: one spike at 10 ms on each spike port; the weight is chosen so that the response
  peaks near 1 (in the unit of V_m) unless the Spike weight field has a value. Pulse: a current from `pulse_start` to
  `pulse_stop`; the current goes into the first continuous input port (what a `dc_generator` connects to), else into the
  parameter `I_e`; with neither, no pulse and no f-I curve (a note says so). f-I curve: constant currents from 0 to
  `fi_max`, the spikes of each run counted per second. **Fine steps near the onset:** when the current at which the neuron
  starts to fire is found (`onset.py`, see below), `fi_fine_before` currents (default 10) below it, the current itself and `fi_fine_after`
  (default 10) above it, `fi_fine_step` apart (default 1 pA), are added (never below 0), and the even currents inside that
  stretch are left out: the rate jumps there (0 Hz at 375 pA, 16 Hz at 376 pA for the example) and the even steps cannot show it. The result has the whole curve (`currents`, `rates`) and
  the segment on its own (`fine`); the tab draws the whole curve and a zoom on the segment, whose axis runs from the smallest to the largest current of it. Both numbers 0 turn it off. The defaults for the pulse (1.5x) and the top of the curve (2x) come
  from that current, else 500 and 1000. **The onset is measured** (`onset.py`, `find_onset`, asked for by the worker when the pulse or the f-I
  curve is wanted, once): the formula `rheobase` is the first guess; two runs of 300 ms at 1.01x and 0.99x the guess (stopped at the first
  spike, `simulate(until_spike=True)`) confirm it (`how: "confirmed"`), else it looks upwards (from 2x the guess, or 100 pA without one,
  doubling up to 12 times) for a current that makes the neuron fire and halves the bracket until it is 0.1 pA or 0.1 % wide
  (`how: "measured"`). None when no current fires it or it fires with none: the plan of the f-I curve then has `no_onset: true`, no `fine`,
  and the tab says so (the old note "not known" is gone). It depends on the step only, so no part key changed; the engine number
  in the keys of the files (`ENGINE` in `version.py`) went up, so results made with the formula are not served.
- **A regular train** (`train_kind` 1, `train.regular_times`): a spike every `1000 / train_rate` ms, the first half an interval in; the seed
  is ignored; the result says `kind: "regular"|"poisson"` and the section "Regular train: ..." (a result without `kind` is Poisson).
  The setting is a number (0 or 1, like the seed): settings are numeric fields. It is in the `train` part only: **the rate sweep stays
  Poisson**, and it does not depend on the kind (its weight does not either).
- **A bursting train** (`train_kind` 2, `train.bursting_times`): bursts of `burst_spikes` (default `BURST_SPIKES` 5) spikes `burst_gap` (default
  `BURST_GAP_MS` 5 ms) apart, one burst every `spikes * 1000 / rate` ms (never less than a burst and a gap), the first half a period in, so
  the mean rate is the setting (for rates up to `1000 / gap` Hz). `train.train_times(kind, ..., burst)` picks the kind; the result says
  `kind: "bursting"` and `burst: {spikes, gap}` (the note of the figure reads it; a result without it is a burst of 5 spikes 5 ms apart).
  The two settings are in `PART_KEYS["train"]` only (the sweep is Poisson), after "Train kind" in the group, and are used only for kind 2.
- **The noisy current** (part `noise`, `experiments.noise_response`, `renderNoise`): mean (default 0.8x the onset) and standard deviation (0.3x
  the onset) with a seed, Gaussian, a new sample every `NOISE_HOLD_MS` (2 ms): a sample at every 0.1 ms step is averaged away by the membrane
  (a std of 38 pA gave 0 spikes with a 10 ms membrane), the held noise is not. The result is a trace with `mean`, `std`, `seed`, `duration` and
  `rate`. It follows the ramp and comes before the f-I curve; needs a current input; `ENGINE` is 4.
  `noise_kind` 1 makes it an **Ornstein-Uhlenbeck** current instead (`experiments.ou_drive`): the same mean and `std` (of the whole run), the
  correlation time `noise_tau` (10 ms), updated exactly for the time since the last call (`x = x * e^(-dt/tau) + sqrt(1 - e^(-2 dt/tau)) * N(0,1)`,
  so the time step does not change the process) from a first draw of the stationary distribution; the result has `kind` (`white` or `ou`) and, for
  `ou`, `tau`, and the note says which. Both settings are in `PART_KEYS["noise"]` only.
- **The mix of trains** (part `mix`, `mix.mix_response`, `characterisation-mix.ts`): one run with a Poisson train on **every** spike port at
  once. An excitatory port gets `mix_exc_rate` (default the rate of the spike train), an inhibitory one `mix_inh_rate` (default 0.3 times the
  excitatory rate, `INHIBITORY_SHARE`: equal drive from both would cancel and the neuron would not fire), each with the weight of its train in
  the spike-train figure (`port_drives`, so it depends on `train_rate` and `train_weight`, and a change in the train's group asks for the mix
  too: `GROUP_PARTS.train`), a seed of its own (`mix_seed` + the port's index) and `mix_duration` ms. The result has the output `rate`, the
  trace, the `spikes` and a `ports` list (`port`, `effect`, `rate`, `weight`, `inputs`); with fewer than two ports it is `{message}` only
  (`mixRun()` is null then, and the figure says the message). One event, kept like the train; after the train in `PARTS` and in the sections
  (so the e2e lists and the `renderResult(...)[n]` indexes after it shift), not counted in the estimate for one port. The marks at the
  bottom of the plot are the spikes of all ports together. A mix of several trains on one port is not made.
- **The current ramp** (part `ramp`, `experiments.ramp_response`, `renderRamp`): a current that rises in a straight line from 0 to
  `ramp_max` (default 2x the onset, the group's "Ramp top current") in `ramp_duration` ms (500). The result is a trace like the pulse's with
  `maximum`, `duration` and `first_spike_at` (the current at the time of the first spike, None when it did not fire: a slow rise finds the onset
  a little above the true one, because the membrane lags). It depends on `step`, `ramp_max`, `ramp_duration` only (`PART_KEYS`), runs after
  the pulse and before the f-I curve, needs a current input like the pulse (`runner` treats `ramp` with `pulse` and `fi` when the model has
  none), and its traces are in the variable picker (`traces()`). Adding a part means: `PARTS`, `PART_KEYS`, `suite`, `events`
  (`fresh`, `merge`, `events_of`, `part_done`), `runner` (kept parts, no-current), `ENGINE`, and in the UI `GROUPS`/`GROUP_PARTS`/`MARKER`,
  `SETTINGS`, `emptyResult`/`applyEvent`, `renderResult` (the section order is the group order) and the e2e lists of requests.
- **Two characterisations at once** (`slots.py`, `Characteriser(workers=)`, `WORKERS = 2` in `core.py`; a bare `Characteriser` has 1): `Slots`
  lets at most `workers` runs hold a worker, and **never two runs of one model text**, because both would put the generated code in the text's
  folder (`worker._keep` removes the old folder before it moves the new one in, under a worker that imports from it). Runs of different texts
  go side by side (measured: the example and the conductance model together took 12.7 s, the longer of the two). A run that waits takes the text
  first and then a slot (so it never holds a slot while it waits for its text) and looks every 0.2 s whether it was cancelled. The generated
  folders are pruned only when no run is going (`Slots.idle`), and a run marks its folder as used (`_touch`) so the models used last are the ones kept.
  Tests that used `runner._run_lock` use `runner._slots.idle`.
- **The parts come one at a time** (`events.py`, `suite.characterise_events`, `runner.stream`): the worker writes one JSON
  event a line to stdout as soon as a part is ready: `stage` (`generating`, `simulating`), `verdict`, `meta`, `psp`, `train`,
  `pulse`, `notes`, then `fi_plan` and a `fi_point` for each current, the slow one last (a curve of 40 currents with long runs
  takes minutes). `merge` adds the events up on the server (`run`, the cache, the files) and `applyEvent` in
  `characterisation-model.ts` does the same in the page, so the tab draws each part when it arrives: the sections
  that have not come say "Computing…", the f-I curve is drawn with the points it has over the whole axis and counts "k of N currents",
  the status says what is going on. `POST /api/characterisation/stream` answers one `{ok, data: event}` a line (NDJSON); the
  older `POST /api/characterisation` still answers the whole result. **Stop and switching models cancel the run**:
  Run is a Stop button while it goes; the page aborts the request, and the server (`RunResponse` in `api.py`) cancels and
  closes the run when the response ends however it ends, which kills the worker (`RunStream.cancel`, from any thread: it also
  ends a wait behind another run) and frees its slot at once; an unfinished run is not kept. Without that a client that went
  away left the worker running and the next run queued behind it for minutes.
- **One part at a time, and changing a setting makes only what depends on it again.** Every part (the facts about the model,
  the synaptic response, the spike train, the rate sweep, the pulse response, the f-I curve) is kept on its own, under the key
  `part_key(code, part, settings)` where the settings are those in `PART_KEYS` (`options.py`) for that part: `step` for all,
  the spike weight for the synaptic response, `train_*` for the train, `train_rate`, `train_weight`, `train_seed` and
  `sweep_*` for the sweep (it takes the weights, the seeds and the default top rate of the trains), `pulse_*`, `fi_*`.
  **A new setting must be added to `PART_KEYS`** (a test checks that every setting is in some part), else changing it would
  not make anything again. `POST .../stream` takes `parts` (names; none: all): the parts that were made before are served
  at once, the worker (one process) makes only the others (`parts` in its request) and each part is kept as soon as it is
  all there (a curve when its last point has come); a run that is stopped keeps the parts it finished. The generated code is
  kept too (`<workspace>/.characterisation/generated/<hash of the text>/`, the 8 models used last, with the NESTML version:
  another version generates again), so a run of one part is a second or less. A model that cannot be simulated is kept as a
  verdict for the text, whatever the settings. In the page, **a change of a setting** (Enter, or leaving the field) makes the
  figures of its group again once charts are drawn for this model and text (`changed` in `characterisation-panel.ts`): the
  group shows "Computing…" and the other figures stay; the train group asks for the train and the sweep (the server serves the
  sweep as it was when what it depends on did not change), the time step for all; a change while a run goes stops it and goes
  on with the parts that are not made yet. Run asks for all, so it is free when nothing changed. Before anything is drawn a
  setting only waits for Run.
- **Runs are kept in files.** A finished result (`ok`, `model_errors`, `cannot_simulate`) is written to
  `<workspace>/.characterisation/<sha256 of text + settings>.json` (`store.py`: written whole and moved into place, a file
  that does not parse is ignored, the 400 newest files are kept, a run is up to six). The tab looks for the stored run of the text on the screen when
  it is shown and after every switch of model (`restore`), so coming back to a model draws its charts at once (about 0.1 s)
  instead of running again, also after a reload or a restart of the server. **The charts follow the model:** once charts
  have been asked for (a Run, or a stored run shown), switching to a model that has no stored run drops the charts of the
  old one and runs the new one by itself (`restore` then `start` in `characterisation-panel.ts`); a run that finishes
  after another switch is not shown for the wrong model but followed by a look for the model now on the screen. Editing
  the text of the same model replaces nothing: the charts stay, marked as old, until Run. The first open of the tab only
  explains and waits for Run. The same key serves the in-memory cache.
- **Variables.** The state variables come from the getters of the generated class in the order of the code (`state_names`):
  a model that NESTML solves numerically keeps its state in an array `S_.ode_state` (conductance models, the Hodgkin-Huxley
  family), some keep both kinds; the solver's own variables (`..__X__..`, `..__d`) are not shown.
- **Plot groups** (`characterisation-groups.ts`): each figure is a `<details class="ch-group" data-part="psp|train|sweep|
  pulse|fi">` that can be opened and closed (click its title), with a "Settings" section inside it that holds only the
  settings of that figure (`GROUPS[].keys`: the spike weight; the train's rate, weight, run and seed; the sweep's rates, top
  rate and run; the pulse's current, start, stop and run; the f-I curve's largest current, currents, run of each and the
  fine segment); the time step, which is for all of them, is the one setting left under the Run bar. The groups and their
  fields are made once and stay (a field keeps its value and focus while the charts are drawn again); a draw replaces only
  the body of each group (`Groups.show` moves the contents of each drawn section into its group and drops its `h3`: the
  title is the summary of the group). **A figure that is closed is not made**: Run, a switch of model and a change of a setting
  ask the server for the open figures only (`parts`), and `stored` is asked for them too, so a result is "kept" when the open
  figures are. The panel knows which groups have a plot (`fresh`: made for this model, text and settings): a change of a
  setting of a closed figure drops its plot (it is for other settings now) and makes nothing; **when a figure is opened and
  has no plot it is made** (`opened`: only that figure, or all the open ones when the charts on the screen are of another
  text), while a figure that has its plot just shows it. Closing never drops a plot. Which groups are closed is kept by name in localStorage
  (`nestml-codium-characterisation-closed`). A model that cannot be simulated empties the groups and shows the reason
  above them. The open state of a `<details>` is written by its `toggle` event, which comes a moment after the click: in
  e2e wait for the stored value before reloading, and open the group and its Settings before `fill` (the helper `setting`
  in `e2e/characterisation-run.mjs`), the fields of a closed group are hidden.
- **The panels of the screen** (`options.screens`, `characterisation-panels.ts`): the parameter screen is a list of 1 to `MAX_PANELS` (6) panels,
  each with the nine `screen_*` settings of its own. The server parses `screens` (a list of objects with `screen_*` keys, each checked as the
  flat ones are); the flat `screen_*` settings are the base of every panel (a key a panel does not give) and, when there is no `screens`, the one
  panel. A panel is the old screen: `PART_KEYS["screen_panel"]` are its settings, and **each panel is kept on its own** under that key with the
  settings of that panel (`options.panel_options(opts, panel)`, the runner's `_kept_panels`, `_missing_panels`, `_has`), so adding a panel, or
  changing one, makes only that panel; a panel is found by its settings, not its place (swapping two makes nothing). The worker gets `panels`,
  the indexes to make, and `resume["screen"]` is the stopped panels by index as text (`"0"`: JSON keys); a panel comes as one `screen` event
  `{index, panel}` as soon as it is made, `result["screen"]` is the list (`merge` and `applyEvent` fill it; a `meta` event cuts it to the number
  of panels asked for, so a panel that was removed goes), and a panel that was stopped by its time limit is kept as `partial_screen_panel`.
  `PART_KEYS["screen"]` is only `step`, `weight` and `screens`: the part is never kept whole. In the page `ScreenPanels` makes an editor for each
  panel (fields made once and kept), "Add parameter" (a text field with the model's parameters, up to 6) and a remove button (not for the last
  panel); the fields of a panel are named like the settings with `, panel N` after the first (`Values, panel 2`) so that a field can be told from
  another's, and each has its own `<datalist>` (an id each). They are in the group's Settings; `readRun` puts them into `options.screens`, and the
  fields of the run are read without the `screen_*` ones (`readSettings(values, include)`). `renderScreen` draws a block for each panel (a heading
  `N: parameter` when there are several, "Computing…" for one not made yet), `ENGINE` is 7. `screen_points2` is an integer setting (a float made
  one setting two keys of a kept panel, 4 and 4.0).
- **The parameter screen** (part `screen`, `screen.py`, `renderScreen` in `characterisation-screen.ts`): a parameter of the model is
  changed over `screen_from`..`screen_to` times its value (`screen_points` values) and one measure is made for each: `rate` at a constant
  current (`screen_current`, default 1.5x the onset), `psp` (the peak of the response to one spike on the first spike port, one weight for
  all values) or `onset` (`find_onset`, the formula guess recomputed for the changed parameters). A changed value is set while the neuron is made
  (`screen.changed` is a wrapper `Model` whose `make` calls `Model.build`, `pinned.construct`: a subclass of the generated class whose `Parameters_`
  holds the values while the constructor runs, so `V_m = E_L`, the internals and parameters worked out from others follow; a value the constructor
  never assigns is written afterwards with `recompute_internal_variables`, as is the value for a fake neuron that has no `build`). It is **one event** that
  comes last (after the f-I curve), is kept like the pulse, depends on `weight` for the psp measure (so a change of the spike weight asks for
  it, `GROUP_PARTS.psp`), and holds `message` (and no values) when the model lacks the parameter, the current input or the spike port. The
  meta lists `parameters` (name, value, unit) for the field's suggestions. Two settings are words, not numbers: `screen_param` (a name or
  empty: automatic; checked against an identifier pattern in `options.py`, `kind: "text"` with a `<datalist>`) and `screen_measure` (one of
  three, a `<select>`, `kind: "choice"`; the train kind is a select too, with `numeric: true` and `labels`, and is sent as 0, 1 or 2): `characterisation-form.ts` makes the fields. `ENGINE` is 5.
- **A second parameter in the screen** (`screen_param2`, `screen_points2`, 4 by default, at most 7): the measure is made for every pair
  (`grid[j][i]` is for `values2[j]` and `values[i]`, `results` is empty; `_second` in `screen.py` says why a second parameter cannot be used:
  none such, or the first one again). Both parameters use `screen_from` and `screen_to`. The figure is a curve for each value of the second
  parameter, in steps of one hue (`ch-line fam-0` to `fam-6`, `color-mix` with the background, so light and dark follow) and a legend
  (`.ch-legend`); an empty second field is one parameter. The cost is the product (9 x 4 runs by default, and a search for each in the
  onset measure), so the time limit matters here: a stopped grid keeps the rows it began (`values2` is cut to them) and `incomplete.of`
  counts points. No `ENGINE` bump: the keys of the part include the new settings, so old files are not matched.
- **The estimate before Run** (`characterisation-estimate.ts`, `.ch-estimate` under the view buttons): the simulated milliseconds of the
  figures that are open (`workMs`: per spike port, the onset search of 15 runs of 300 ms once for the figures with a current, the curve with
  its fine part, the product of the two parameters in the screen) over the step, over a speed in steps a second. The speed is a slow guess
  (100 000; a simple neuron does about 300 000) until a run has shown it (`learn` from `duration_s`, not for a run served from files, which
  counts the cached figures as work and so reads a little slow). It is redrawn when a setting is committed, a view is chosen, a figure is
  opened and a run ends; it turns red and says so when it passes the limit of the run (`run_budget`, 150 s unless set). The defaults in the file mirror `options.py`.
- **A stopped figure goes on** (`partial.py`, `runner._keep_partial`, `_resume`; `resume` in the worker request and in
  `characterise_events`): when a run ends with a sweep, a curve or a screen that was asked for, begun and not whole (its time limit, Stop, a
  closed stream, the limit of the run), what it had is kept under `partial_<part>` with the settings of the part (so it is only ever served
  to the same settings). The next run puts those partials in the request; `fi_points`, `sweep_points` and `screen_response` take them as
  `known` and give those points at once, without a run and without using the budget, then simulate the rest. The partial is not removed when the
  figure is finished (it is pruned with the files), and `Characteriser.stored` never sees it. A test that replaces `characterise_events` must
  accept `resume` as a fourth argument.
- **The heatmap of two parameters** (`characterisation-heat.ts`, `drawHeat`): the same grid as the curves, a cell for each pair (the first
  parameter along the bottom, the second up the side from the least), shaded in 9 steps of one hue (`ch-cell h-0` to `h-8`, `color-mix`
  with the background; `none` is a grey cell for a pair with no result, a cell a stopped screen did not reach is not drawn), the number in
  the cell when it is 34 px wide at least, the cell of the model's own values framed (`ch-cell-base`), a `title` on each cell, and a scale
  under it. Both views are in the figure, `.ch-screen-curves` and `.ch-screen-heat`, one `hidden`: the buttons (`.ch-styles`, only for two
  parameters) choose and the choice is kept in localStorage (`nestml-codium-characterisation-screen-style`), not a setting of the server.
  The shades come from `scaleOf(numbers)`: an even scale from the least value to the most, or **a logarithm** (`log1p(value - least)`) when
  the most is more than 10 times the middle of the values above zero (a threshold below the resting potential makes a neuron fire at every
  step, 10 000 Hz, against a few hundred elsewhere: on an even scale that row takes all the shades and the rest looks flat) and the least is
  not below zero. The plane uses the same `position()`, and the scale under the figure says "logarithmic" then (`.ch-scale-note`); its bar
  is drawn even all the same (a gradient in CSS), so it shows only the direction, light to dark.
  The heatmap registers its numbers in `SPECS` as a series for each value of the second parameter, so SVG and CSV export work as for the
  charts. `characterisation-chart.ts` exports its SVG helper `el` for this.
- **The plane** (`characterisation-plane.ts`): a third view of the same grid, `drawHeat` with `smooth: true` (`.ch-screen-plane`, the button
  `data-style='plane'`). The values between the grid points are interpolated (bilinear, points at the middle of their cells; a point with
  no value counts for nothing between values, and a square whose nearest point has none is grey) and drawn as squares of 4 px, one
  colour (`ch-px`, the accent) with a `fill-opacity` from 0.1 to 1: no canvas and no script, so the exported SVG looks the same (the export
  copies `fill-opacity`). Over the squares lie transparent `ch-hit` rects, one for each pair, that carry the `title`; there are no numbers in
  the plane and no contour lines. It is only a drawing between the points: it shows no value the model was not run for.
- **The time limit of a figure** (`budget.py`, setting `part_budget`, 30 s, "Time limit of a figure" under Run): the rate sweep, the f-I
  curve and the parameter screen check a `Budget` between their points; when it is used up the figure ends with the points it has and a
  `limit` event (`part`, `after_s`, `done`, `of`) says so, and the figures after it are still made. The checks are between points, never
  inside a run, and never after the last point (a finished figure is never marked). A stopped curve is **not kept** as a figure (`part_done` is false;
  the screen is marked `incomplete`), but its points are kept as a *partial* (see below), so a later Run goes on from them, and `part_budget` is in no `PART_KEYS` (it changes how far a figure
  gets, not what a whole one holds; the test of the settings exempts it). The UI shows a note in the figure (`limitNote`) and no
  "Computing…". The whole run has its own limit, the setting `run_budget` (150 s, 20 to 1800, next to the time limit of a figure; the runner takes it from the options of the run, `Characteriser._limit`, and a runner made with `timeout=` keeps that fixed, for tests). It is in no `PART_KEYS`: it decides how long the worker lives, not what a figure holds. The worker is killed at it, so a longer limit is for slow models, and the parts made by then are kept. The real neuron is fast (about 60 points of 2 s
  in 4 s), so the e2e (`characterisation-limit.mjs`) makes the work bigger with a time step of 0.02 ms, not a smaller limit (5 s is the least).
- **Views** (`characterisation-views.ts`, `Groups.setView`): the nine figures are in three views chosen by buttons under the
  Run bar, **Synapse** (response, train, mix of trains, rate sweep), **Stimuli** (pulse, ramp, noise, f-I curve) and **Parameters** (the
  parameter screen). The groups of the other view are `hidden` (their plots stay) and **are not made**:
  `Groups.isOpen` is "open and in the view shown", so Run, a change of a setting and a switch of model make the figures of
  the view that is shown only, and choosing a view makes its open figures that have no plot (`viewChanged`; a run that is
  going carries on with the parts it has not made). The view is kept in localStorage
  (`nestml-codium-characterisation-view`). Stopping or switching a run keeps what it had made (`abort` marks the finished
  parts fresh and `ranFor` is the run's text), or a view change would throw the figures away. The scroll panel has
  `scrollbar-gutter: stable`: a scrollbar that came and went changed the width the charts are drawn for. In e2e `view(name)`
  and `show(part)` (from `characterisation-run.mjs`) switch views: `setting` and `toggle` do it for the figure they touch,
  and the whole result of a run exists only once all three views have been shown.
- **A kept part belongs to a version of NESTML.** The key of a part in a file includes the version that the worker's
  interpreter reports (`version.py`, asked once per runner with a 15 s limit; `?` when it cannot say, which no version
  shares), so after an upgrade the old files are not served (they are pruned with the others, 400 files). The key of a
  part in memory has no version: the interpreter is the same for the life of the server. A test that builds a runner
  with a fake interpreter and files must pass `nestml=VERSION` (`tests/characterise_support.py`), or the runner cannot
  find what was kept.
- **Charts can be saved** (`characterisation-export.ts`): `Groups.show` puts each chart in a `.ch-chart-wrap` with an SVG and
  a CSV button (shown on hover or focus; a clicked button keeps the bar shown until it loses focus). The SVG is the drawn
  chart with the computed style copied into each element (a file has no style sheet) and a background in the theme's
  `--bg`, so it looks as on the screen, in the theme that is on. The CSV is made from the `ChartSpec` that drew the chart
  (`SPECS`, a `WeakMap`), not from the drawing: `series,x,y` with a row per point and per spike mark. Files are
  `characterisation-<part>-<n>.svg|csv`. A new kind of chart needs `name` on its lines for a readable CSV.
- **The Run bar is sticky** (`.ch-bar` in `characterisation.css`): it stays at the top of the panel while the charts
  scroll. `top: -8px` because the panel body has 8 px of padding above the tab; with `top: 0` a strip of charts shows
  above the bar. Its background is `--bg`, so it works in both themes. Checked in e2e (bar top equals body top after a
  scroll, Run is not covered).
- **Variable picker** (`characterisation-variables.ts`): a "Variables" section under the settings lists the state variables
  of the model (with units) as checkboxes; the ones that are plotted are checked. The run records all of them, so a click
  only draws the charts again (no run). Automatic (the default, and what "Automatic" gives): the main variable and up to three
  that change (`plotVariables`); once something is clicked the choice is the list of names, drawn in the order of the model,
  also variables that stay constant, in the synaptic response, the spike train and the pulse response alike (the pulse
  current and the f-I and rate curves are not state variables). The choice is kept in localStorage by name
  (`nestml-codium-characterisation-variables`): it applies to another model that has variables of those names, and when
  none of them is there it is automatic; unchecking the last variable goes back to automatic. The threshold line is for the
  main variable, the spike marks and the input marks go on the first chart. A re-draw while the run is still coming does
  not rebuild the checkboxes unless the list or the checks changed (a click on a box being rebuilt would be lost); in
  Playwright use `click()` on the last box, not `uncheck()`, which sees it checked again and clicks twice.
- **Plots.** `characterisation-chart.ts` draws small SVG charts (pure arithmetic: `extent`, `niceTicks`, `formatTick`);
  `characterisation-view.ts` (with `-currents.ts` and `-parts.ts`) builds the sections for the width of the panel: the panel measures its body and draws the
  charts that wide (a `ResizeObserver` draws them again when the width changes by 8 px or more: a bottom dock makes the panel
  twice as wide), so the plot gets the room and the text keeps its size; a chart is a little taller in a wide panel. It builds: the main variable (V_m) first with the spike threshold (pulse run only)
  and the output spikes as marks, then up to three other state variables that change; a variable that stays constant is not
  drawn. Everything from the model goes in through `textContent` / `setAttribute`. The chart style is in `characterisation.css`.

## Model library (fetch from GitHub)

- `knowledge/models_fetch.py` reads the file list of `nest/nestml` with one call to the GitHub trees API
  (`/git/trees/<ref>?recursive=1`), then downloads each `models/<kind>/<name>.nestml` from
  `raw.githubusercontent.com`. Only `https` and only those two hosts are allowed (`http_get`); the user agent is
  the generic `nestml-codium`. No token is used, so GitHub's unauthenticated rate limit applies to the one API call.
- Default ref is `v<installed NESTML version>` (today `v9.0.1`), so fetched models match the parser used to
  validate. `ref=None` means default; an empty string is an error. Refs with `/` are not supported.
- Shared folder: `$NESTML_LIBRARY_DIR`, else `~/.local/share/nestml/library`. Layout
  `<kind>/<name>.nestml` and nothing else (no manifest; a test checks the folder holds only `.nestml` files, and
  the ref and counts are in the fetch report and CLI output instead). It is separate from
  the workspace, which holds your versioned edits; `import_library_model` copies one into the workspace.
- Only paths of the form `models/<kind>/<name>.nestml` with plain identifier names are taken; anything else is
  listed as `skipped`. One failing file is reported in `failed` and does not stop the rest.
- Writes are atomic (temp file, then rename). A re-fetch replaces earlier copies of the same models.
- At v9.0.1 that is 40 models (30 neurons, 10 synapses), all under 12 KB; a real fetch took about 15 s because
  files are downloaded one at a time.
- Tests inject a fake downloader (`getter=`), so the suite never touches the network. A real fetch was run once
  by hand, and `iaf_psc_delta_neuron` and `iaf_psc_exp_neuron` validated cleanly with our checker.
- CLI: `nestml-fetch-models [--ref REF] [--kind neurons|synapses]... [--dest DIR]`; exit code 1 if nothing was
  saved or any file failed.
- Model docs: `knowledge/docs_fetch.py` (CLI `nestml-fetch-docs [--ref REF] [--dest DIR]`) takes
  `doc/models_library/<name>.rst` from the same tree listing, converts it with `knowledge/rst.py` (a copy of nest-codium's
  converter, so keep the two in step) and writes `<docs>/models/<name>.md` with a source banner. Folder:
  `$NESTML_DOCS_DIR`, else `docs/` beside the library folder (`~/.local/share/nestml/docs`). At v9.0.1 that is 51
  docs; the 79 other files in that folder (78 PNG, 1 HTML) are not fetched. It also writes `<docs>/language.md`
  (all of `doc/nestml_language.rst`; in NESTML 9.0.0 the reference is
  `doc/nestml_language/nestml_language_concepts.rst`, which the fetcher also looks for, and a repository with neither is
  reported in `failed`, not skipped) and `<docs>/functions.md` (its "Functions" section: user and predefined
  functions, predefined variables, print; cut out by heading with `extract_section`, so a renamed heading is
  reported in `failed`, not silently empty).
  `sqrt` and `log` are not NESTML functions (use `ln` and `log10`). Same hosts, limits and exit codes
  as the model fetch; tests inject a fake downloader (`tests/test_docs_fetch.py`).
- Static files (`workbench/static_files.py`): every answer from the editor's static mount carries
  `Cache-Control: no-cache`. That does not stop the browser from storing `app.js`; it makes it ask each time, and the
  `ETag` and `Last-Modified` Starlette adds turn an unchanged file into a small `304`. Before, there was no cache header
  and a tab kept running the old bundle after a rebuild (hover worked only after a hard reload). A tab opened
  before this change still has the old, header-less copy once: reload it once (Ctrl+Shift+R). API answers
  are not cached by browsers (no validators). `tests/test_static_files.py`.

## Language spec (`model/spec/`)

- `nestml-gen-spec` writes `nestml-<version>.json` for the installed NESTML: keywords, blocks, types,
  operators, predefined functions (parameter and return types; `documented` says whether the docs list them),
  variables and units (base names plus prefixes; `expand_units` gives the names). `--check` compares only what
  pynestml decides, so it works without the fetched docs or network. The `discrepancies` section lists where pynestml
  and the docs disagree; pynestml wins. Plan and open steps: `plans/language-spec.md`.
- Where the spec is stored: the output goes to `$NESTML_SPECS_DIR`, else `~/.local/share/nestml/model_specs` (beside
  `library/` and `docs/`; `--out DIR` names another). It is read from there first and from the snapshots shipped in
  `model/spec/data/` second; a bad file in the user's folder is passed over, and a NESTML newer than every snapshot gets
  the newest one there is. So after upgrading NESTML run `nestml-gen-spec` (after `nestml-fetch-docs`, for the
  descriptions) and restart the server: the spec is read once per process. `--shipped` writes or checks the shipped
  snapshots instead; only a maintainer does that, and commits them (`tests/test_spec.py` fails on a stale shipped one).
  The tests never see the user's folder: `tests/conftest.py` points `NESTML_SPECS_DIR` at an empty temporary one.
- Snapshots shipped: `nestml-9.0.0.json` and `nestml-9.0.1.json` (identical apart from the two version fields). To make
  one for another NESTML, install it in a scratch venv and point the generator at it, with the docs of the same tag:
  `nestml-fetch-docs --ref vX --dest D`, then `PYTHONPATH=packages/nestml-codium/src nestml-gen-spec --shipped --python
<venv>/bin/python --docs D`. `check-all.sh --matrix` runs the whole suite, including the snapshot check, against the
  built wheels of both versions, so a missing snapshot fails there.
- Completion and hover (`model/spec/completions.py`) read the spec, not lists of their own: types, keywords, blocks
  and the literals `true`/`false` with the descriptions of `model/spec/descriptions.py` (the only hand-written text),
  functions (detail is the signature, hover adds the docs' sentence; `pow` is offered and marked as not in the
  docs), the variables `e`, `pi`, `t`, and a short list of SI units (`COMMON_UNITS`, bare and with the prefixes
  `T G M k m u n p f`; matched case-sensitively; 200 names, all checked against the real NESTML in
  `tests/test_completions.py`). The spec used is the installed NESTML's, else the newest there is.
- The highlighter reads the spec too: `GET /api/vocabulary` (`WorkbenchCore.vocabulary`, built in
  `model/spec/completions.py` from the same spec and unit list as completion) returns `blocks`, `keywords`, `types`,
  `atoms` (`true`, `True`, `false`, `False`: the lexer accepts both spellings, only `true`/`false` are suggested) and
  `units`. `<nest-code-editor>`'s page (`ui/src/main.ts`) fetches it once after the editor exists and swaps the
  language in through a CodeMirror compartment; `parseVocabulary` ignores anything that is not five lists of
  strings, and the built-in lists in `nestml-language.ts` stay in use until then or if the call fails. Because the
  list now holds one-letter units (`C`, `N`, `T`, `S`...), such a name is coloured as a unit only after a number
  (`1 s`, `1 / s`) or as the type of a declaration (`x m = 1 m`). Checked by `pnpm e2e highlight`.
- MCP: `nestml://spec` is the whole spec of the installed NESTML (the newest shipped snapshot when there is none for
  it) as JSON, about 50 KB because `units.base` lists 2348 names; `nestml://spec/{section}` returns the version and
  one of `lexicon`, `descriptions`, `functions`, `variables`, `units`, `discrepancies` (`SECTIONS` in `model/spec/load.py`);
  any other name is an error that lists them.

## Worker crashes (numpy/scipy segfaults)

- About 1 pynestml process in 15 died with SIGSEGV (exit status -11) on this machine, even for a valid model:
  `python -X faulthandler` shows it in garbage collection at interpreter shutdown, after the result was written
  (numpy/scipy extensions), and rarely (about 1 in 100) while importing pynestml. The checks looked flaky: an
  `NML_INTERNAL` finding whose message was the last pynestml log line (`Start processing ...`), `internal` generation
  verdicts, and failing tests in `test_generation.py` and `test_completions.py`. Fixed in three places: the one-shot
  workers (`model/validate/worker.py`, `generate_worker.py`) flush the result and leave with `os._exit(0)`, skipping the
  teardown; `check_code` and `GenerationChecker` try once more when the process was killed by a signal; and the
  message now says `killed by signal N`. The warm validator already restarted its worker once. Tests:
  `tests/test_worker_crash.py` (a fake interpreter that segfaults). 250 of 250 `check_code` runs were right after the
  fix.

## Conventions in this repo

- Lines at most 120 characters, source files under 400 lines (a test enforces the file size).
- The engine package must never import `mcp` or `nestml_mcp_server` (a test enforces it).
- Run tests before committing: `uv run pytest -q && uv run ruff check .`, and for the UI `pnpm check`.
- Push only when asked; `make check-all` (`--e2e` for the browser tests) before every commit.
- Restarting the app for a look: stop only the process that listens on the app's port. `pkill -f bin/nestml-codium`
  also kills the throw-away server of a running `pnpm e2e` / `check-all --e2e`.
- Waiting for a background check from a shell loop: `until ! pgrep -f check-all.sh` never ends (the loop's own command line
  matches); wait on the process id (`while kill -0 <pid>`).
