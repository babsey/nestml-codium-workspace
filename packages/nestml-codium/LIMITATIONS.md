# Limitations

Things that do not work, or work only partly, as of the first version. Each is verified against the code.

## Correctness gaps

- **Concurrent saves rely on hard links.** Saving is safe across processes (the editor and the MCP server on the
  same workspace): each version is written to a temporary file and published with `os.link`, which is atomic and
  fails if the name exists. This needs a filesystem with hard links (fine on Linux and macOS; some network and
  FAT-style filesystems lack them, and then saves fail with an error). Without a base version, a lost race just
  takes the next free number; with one, it becomes a conflict.
- **`validated` is in memory only.** `WorkbenchCore._validated` is lost when the process restarts, and the
  CLI and the MCP server each keep their own copy.
- **Saving does not validate.** `save_model` and `/api/save` store any text up to 1,000,000 bytes, including
  code with errors. Validation is a separate call.
- **Model id and the model's name are unrelated.** The id (`[A-Za-z][A-Za-z0-9_]{0,63}`) names the storage
  directory; the `model <name>:` line inside the code can differ. A file with several models is stored as one.

## Validation

- **Only parsing and semantic checks.** Findings come from pynestml's parser and symbol checks. There is no
  code generation, no target-specific check (for example NEST), and no model-level lint rules of our own.
- **Checks are still not instant.** A warm worker answers a small model in about 0.4-0.6 s and a 5.6 KB model in
  about 1.4 s (was about 2 s and 2.7 s). The rest is pynestml itself, about half of it ANTLR's pure-Python lexer,
  which we cannot speed up from here. Only an identical text is instant (result cache, 128 entries, in memory).
  The first check after starting a server that did not pre-warm (the MCP server does not) pays about 1.5 s.
- **The worker costs memory while the server runs.** One pynestml process stays alive (it is recycled after 500
  checks, and exits when the server stops). There is no idle timeout and no setting to turn it off.
- **One check at a time.** Requests queue behind a single worker; a slow check delays the ones after it. The
  editor ignores stale results, but the server still works through them. Nothing is cancelled; the timeout is 60 s
  and then the worker is killed and restarted.
- **Warnings and errors, plus silent unit factors.** Info-level pynestml messages are dropped, with one exception:
  an "Implicit magnitude conversion ... with factor F" where F is not 1 becomes a warning
  (`IMPLICIT_UNIT_FACTOR`), because it silently rescales numbers. In the 40 official NESTML models it fires for 2
  (factor 1000), so some library models show a warning. Other unit mistakes are **not** caught: for example
  `refr_t' = -1000 ms / s` (a countdown 1000x too fast) produces no message at all, and only simulating the model
  reveals it. "Validates cleanly" therefore does not mean "behaves correctly" (see THINGS_TO_KNOW for how to
  simulate a model without compiling NEST). Findings have no `suggestion` yet.
- **Valid is not the same as generatable; the generation check covers part of that gap.** The live check only parses
  and checks semantics, so it accepts models NESTML will not generate code for (an ODE with mismatched units,
  `V_m += spikes * 1 mV / (1 / s)`). The on-demand generation check ("Check generation" at the top of the Python panel,
  `check_generation` over MCP, `POST /api/generation`) asks NESTML to generate code and reports those. It has
  limits you should know:
  - **It uses NESTML's Python target, not NEST's.** NEST code is never generated (that needs NEST and a compiler),
    so a problem that only appears in NEST's templates is invisible, and a "generated" verdict means "accepted by
    NESTML's analysis and by the Python target", not "will build in NEST".
  - **The Python target fails on many valid models.** Measured on NESTML 9.0.1 over the 40 official models: 25 of
    30 neurons generate; all 10 synapses and 5 neurons crash the target (`UndefinedError`, "Synapses only support
    one spiking input port"). Those are reported as `inconclusive`, never as errors, because no model error was
    logged. So for synapses the check can only find errors, never confirm a model.
  - **Only errors NESTML logs are model errors.** If a model is wrong in a way NESTML does not notice, it
    generates fine (the first `iaf_psc_delta` example generated in 9.x despite a 1000x-too-fast timer).
  - **Slow and heavy:** about 2 s for a small model, a median of 5 s over the official models, 48 s for the worst,
    one CPU-heavy process per call, one at a time (others queue), 180 s timeout. Not run while typing.
  - **Results are cached in memory** (32 reports, by hash of the text); failures of the check itself are not.
  - **No position for some errors** (for example "No free-standing physical units allowed (s)"), and NESTML adds
    warnings such as "Input block not defined!" that are normal for small models.
  - **The editor shows it in a dialog and a header pill** ("Generation ✖ 1 error"), separate from the live findings
    panel, which keeps saying "No problems" for a model the generation check rejects (that difference is the point).
    The pill disappears as soon as the text changes, because the result described other text.
- **Duplicate messages are collapsed** by (severity, text, line, column); pynestml often reports the same
  problem twice.
- **Columns are 0-based, lines are 1-based**, as pynestml reports them. The editor underlines one character
  from the reported column, not the whole token.

## Model library

- **The editor can load library models but not fetch them.** The header's "Library…" button lists downloaded
  models and loads one into the editor (unsaved until you press Save). Downloading is only possible from the
  CLI (`nestml-fetch-models`) or the MCP tool; with an empty library the button just says so in the status line.
- **Loading a library model does not check your workspace.** Saving it under an id that already exists adds a
  new version of that model (no base version, so no conflict check). Change the id box first if that is not wanted.
- **One folder holds one ref.** Fetching another ref overwrites same-named files; files that exist only in an
  older ref are not removed, and nothing records which ref a file came from (the folder holds only `.nestml`
  files, so the ref is visible only in the fetch report).
- **Slow and sequential.** About 15 s for 40 models, one request at a time, no resume and no "only changed files"
  check.
- **GitHub only, `nest/nestml` only.** The repository is a constant. Models outside `models/<kind>/` (for
  example under `tests/`) are skipped. Refs containing `/` (some branch names) are rejected.
- **Network is required to fetch** and is not available offline; listing and reading what is already
  downloaded works offline.
- **Library models are not checked on fetch.** They are stored as downloaded. Two were validated by hand; the
  rest were not.

## Editor

- **Highlighting is a hand-written tokenizer**, not the NESTML grammar. It does not understand structure. A
  one-letter unit (`V`, `s`, `m`, `C`...) is coloured only after a number or as a declaration's type, which is a
  guess: `a / s` and `x m = 1 m` come out right, but a variable that is the last word of a declaration line
  (`rate s`) is read as a type, and a multi-letter variable named like a unit (`ms`, `mV`) is still a unit.
- **Highlighting and completion share one unit list, a short one.** Both read the language spec (the highlighter
  through `/api/vocabulary`) and use 200 common SI units (bare and with `T G M k m u n p f`), not all 3775 that
  pynestml accepts (astronomy and cgs units, other prefixes, compound units such as `mV/ms`). Until the server's
  vocabulary arrives, or when it cannot be read, the editor colours with the built-in lists in `nestml-language.ts`.
- **Unit tooltips cover the 200 offered units only** (the common SI ones, bare and with `T G M k m u n p f`), and say
  what a unit measures, not its full name: the spec has no names such as "volt". Another unit that NESTML knows (`AU`,
  `Gal`) gets none, and a unit used where the context rule does not see one (`x * s`, no number before) gets none.
- **Completion is prefix matching, and it guesses the context.** It knows the variables, input ports, kernels and
  inline expressions the model declares (from the editor text), but not the functions it defines or their arguments.
  What fits the place is read from the line before the cursor and the block it is in, which is found by
  indentation (`ui/src/completion-context.ts`), not by the grammar: a mis-indented line is read as being in the
  wrong block (at the model's level it offers block names), an expression continued over several lines is read from
  its last line only, and where it cannot tell it offers what an expression may contain. Ctrl+Space asks for
  everything where nothing fits. The arguments of a call such as `convolve(` are not treated specially.
- **Version history is only a picker.** The header's "Open…" dialog lists saved models and their versions
  (from `/api/history/{id}`). The page does not show diffs between versions, although the API can return them.
- **"Open…" is for saved models only.** It does not load a `.nestml` file from disk. The unsaved-changes check
  compares the text with what was last loaded or saved in this page; it does not notice edits made elsewhere.
- **No file import or export.** Models live only inside the workspace directory
  (`~/.local/share/nestml-codium/models` by default). There is no "open a `.nestml` from disk".
- **The editor starts with a sample neuron** until a model is opened, and the model-id box defaults to
  `my_neuron`; saving without changing it creates or versions that id.
- **Browser coverage is headless Chromium only, and opt-in.** `pnpm e2e` (100 checks) drives the Save, Open… and
  Library… dialogs, the findings panel, the code generation check (with real NESTML) and the dark/light contrast
  of the caret, tooltips, buttons and secondary text. It is not
  run automatically (there is no CI) and needs a Chromium on the machine. Firefox, Safari, touch input and screen
  readers were not tried (the markup has ARIA labels, untested with a real screen reader). Not covered by it:
  the phone-width layout (only screenshots were looked at), completion/hover content beyond readability, the
  Library button with a very long list, and the MCP-launched editor link.
- **Colour contrast was only audited for tooltips and accent-coloured buttons.** Those now meet 4.5:1 in both
  themes. The new generation pill and the environment banner are not measured. The syntax token colours, the count badges, the grey secondary text and the pills were looked at in
  screenshots but not measured.
- **Findings panel details.** It lists findings in document order; two findings at the same spot are both shown
  (pynestml often reports one problem twice). A finding without a line jumps to line 1. F8 / Shift+F8 use
  CodeMirror's own "next diagnostic" from the cursor, so their order is not tied to the panel's selection. There
  is no copy/export, no grouping by code, and no arrow-key navigation inside the list (Tab moves between rows).
  Info-level findings never appear because the server drops them (see Validation).

## MCP server

- **No MCP App.** `edit_model` returns a loopback link only. Clients that cannot reach the user's browser on
  the same machine (remote or sandboxed hosts) cannot use the editor.
- **`get_ui_state` is only as fresh as the last interaction.** The page posts state on cursor or text
  changes; before that, it returns `{}`.
- **The editor server never shuts down** while the MCP process lives (daemon thread, no idle timeout).
- **Missing tools:** `explain_error`, `generate_code` (actually writing NEST code to disk; `check_generation` only
  checks that NESTML can generate), `search_docs`.
- **`NESTML_PYTHON` must have this package too.** The validator runs `python -m nestml_codium.model.validate.worker` in
  that interpreter, so it needs `nestml-codium` installed as well as NESTML; an interpreter with only NESTML fails
  with "No module named 'nestml_codium'". `get_nestml_environment` reports this as `ready: false` with a reason.
- **Stdio only.** No HTTP transport for MCP.

## Environment

- **pynestml is heavy** (pulls in scipy, sympy and others). First `uv sync` downloads a lot. It is a declared
  dependency of `nestml-codium` under its PyPI name `NESTML>=9.0` (the module is called `pynestml`).
- **Supported NESTML: 9.0 and newer; tested: 9.0.0 and 9.0.1** (`packages/nestml-codium/scripts/test-nestml-versions.sh`, about 1.5
  minutes, built wheels in clean environments). Nothing newer than 9.0.1 exists yet to test, and pre-releases were
  not tried. NESTML 8 is not supported: the editor and validator happened to pass there (8.2.0 and 8.3.0 were run),
  but **models are not portable between 8.x and 9.x**. The example's timer ODE must be written differently in each
  major version (the wrong form is rejected in one and silently runs 1000x too fast in the other), and the validator
  cannot tell, because it does not run the ODE unit check that code generation does. The installer enforces the floor,
  but `NESTML_PYTHON` can point at another interpreter that has an older NESTML. The validator still runs there
  (`ready: true`); `get_nestml_environment` reports `supported: false` with a `warning`, but nothing stops the
  validator. The browser editor shows the warning as a banner under the header. See OPEN_QUESTIONS.md, question 2.
- **Python 3.15 is not supported.** The workspace pins 3.12 and requires `>=3.11`; NESTML packages for newer
  versions were not checked.
- **The Chrome DevTools plugin cannot run here** (it looks for `/opt/google/chrome/chrome`, which is not
  installed). A Playwright Chromium exists in `~/.cache/ms-playwright` and works when started directly.
- **No CI.** `packages/nestml-codium/scripts/check-all.sh` runs every check in one command and `packages/nestml-codium/scripts/test-nestml-versions.sh` checks
  the built wheels, but nothing runs either automatically: not on commit, not on push. It is up to whoever commits
  to run `packages/nestml-codium/scripts/check-all.sh` first (there is no git hook).

## Parameters tab

- Only a plain number (with an optional unit) is edited there. Expressions (`E_L + 5 mV`), booleans and lines that
  declare several names (`a, b real = 1`) are shown, not editable; edit them in the text. Parameters cannot be added
  or removed from the tab. The `state` and `internals` blocks are not listed.

## Model states

- "Validated" is kept in the server's memory only: after a restart every model shows as a draft until it is saved
  (or validated with the MCP tool `validate_model`) again.

## Save

- The undo copies kept before an in-place Save (`<model>/.history/v<N>/`, ten per version) cannot be restored from the
  UI; copy a file back by hand. The trash (`<workspace>/.trash/`) is never emptied by the program.

## Characterisation tab

- **Only models that NESTML's Python target can generate.** The same models that the generation check calls `inconclusive`
  (all official synapse models, 5 of 30 official neurons on 9.0.1) cannot be simulated; the tab says so. A synapse model has
  no neuron to drive alone.
- **Parameter presets** keep the numbers of the `parameters` block only (no state, no expressions), for saved models only; agents have no tool for them.
- **One neuron, fixed experiments.** No network, no plasticity; noise only as a noisy input current or as trains of Poisson spikes; one spike (weight chosen or given) at 10 ms, a
  single rectangular current pulse, constant currents for the f-I curve. Several spike ports get one run each.
- **The fine steps are placed at a measured onset.** The current at which the neuron starts to fire is guessed from
  `(V_th - E_L) * g_L` or `* C_m / tau_m`, and two short runs (1 % above and below, 300 ms each, stopped at the first
  spike) confirm it; if they do not, or there is no formula, a search finds it (10 to 12 such runs). A neuron that
  needs more than 300 ms to fire near its onset (slow adaptation) gets an onset that is too high; one that does not
  fire with any current up to 100 x 2^12 (or 2 x 2^12 times the guess) gets no fine steps and the f-I curve says so;
  one that fires with no current has no onset. Each fine current is a run of its own: 21 more runs of the length of
  each run (about 21 x 0.1 s for a simple neuron, more for the
  Hodgkin-Huxley family).
- **The noise is Gaussian**, held for 2 ms at a time or an Ornstein-Uhlenbeck current (the setting "Noise kind"; its correlation time is a setting too), never a synaptic one, added to the current only: no noise in a
  parameter or in the membrane, and the noise of one run is one seed. Its defaults (mean 0.8 and standard deviation 0.3 times the onset)
  are for a leaky neuron: a neuron with a slow membrane needs a larger one to fire.
- **The time estimate before Run is a guess**: it counts simulated time and divides by the speed of the last run (a slow default before any run); a model with
  many state variables or an adapting neuron can be several times slower per step than the one that showed the speed, and the search for the onset is
  counted as 15 runs. It says so ("a guess") until a run has shown the speed.
- **A long figure has a time limit** (30 s, a setting, 5 to 600 s): the rate sweep, the f-I curve and the parameter screen stop between two
  points when it is used up and show the points they have. The limit is not checked inside a run (one point, up to 2 s for the curve, longer
  for a big model), and a stopped figure is not kept as a figure: the next Run goes on from its points (they are kept for the same settings only; a change of one setting
  of the figure starts it again). The whole run stops at its own limit (150 s, the setting "Time limit of a run", 20 to 1800 s).
- **The parameter screen is a list of panels (1 to 6), each a screen of one parameter, or two, with settings of its own** (the parameter, the second parameter, the measure, the range, the number of values, the current and the length of a run; panels are added for any parameter of the model and removed again; they are not remembered when the page is reloaded). A panel changes one parameter, or two (the second gives a curve for each of up to 7 values, both over the same range of factors), over values from 0.5 to 1.5 times the one of the model (a zero is taken as 1), and
  measures one of the output rate at a constant current (1.5 times the onset of the model), the peak of the response to one spike (one
  weight for every value) and the onset current. Each value is set while the generated neuron is made
  (`pinned.py`), so the state it starts from (`V_m = E_L`), the internal variables and the parameters that are worked out from others follow it, with
  no new code generation. A parameter that the constructor does not assign as `self.P_.<name>` is written afterwards and then only the internal
  variables follow; a number that NESTML folded into the generated code is not. No third parameter. The two can be drawn as curves, as a heatmap (a cell for each pair) or as a plane (the same grid interpolated between its points, with no numbers: a UI choice). The shades are an even scale, or a logarithmic one when a few values are far above the rest (the scale says so); the bar under the figure is always drawn even. The onset measure runs a
  search for each value (a few seconds each for a slow model).
- **The ramp is one straight rise from 0** to a top current over one length: no steps, no down-ramp, no holding current before it. The first-spike
  current it reports is a little above the onset (the membrane lags the rising current), so the onset of the f-I curve is the better number.
- **The rate sweep is Poisson only**; the train figure can be Poisson or regular (the same rate and weight on every spike port).
- **Three kinds of spike train: Poisson, regular and bursting**, the same rate and weight on every spike port (an inhibitory port with the same
  weight is the mirror image). The bursting train has bursts of `burst_spikes` spikes (5, 2 to 50) `burst_gap` ms apart (5, 0.5 to 100: settings of the train), one burst every spikes x 1000 / rate ms (bursts follow each other at spikes x gap ms for rates above 1000 / gap Hz); only the spike train uses them (the rate sweep is Poisson); the excitatory and the inhibitory trains together are a figure of their own (the mix: one Poisson train on every spike port at once, the excitatory ports at one rate and the inhibitory ones at another, each with the weight of its train; it needs two spike ports at least, and several trains on one port are not made). The
  rate sweep (output rate against input rate) keeps the weight of the train and changes only the rate, one run of 1 s for
  each rate: its curve is noisy (the spike count of one run) and a sweep of 11 rates on two ports is 22 runs (about
  22 x 0.1 s for a simple neuron, more for the Hodgkin-Huxley family; it comes before the f-I curve). The automatic weight is a first-order estimate for a linear
  neuron: a conductance-based neuron or one with adaptation gets the same weight and is driven more or less strongly than
  nine tenths of the way to its threshold.
- **The variable picker chooses for the three trace figures only**, and by name: a model with a different naming starts
  with the automatic choice, and the choice is one for all models (not kept for each model). More than about eight charts
  in each figure are slow to draw and long to scroll.
- **Excitatory or inhibitory is told from one spike's effect on the main variable** (the area under its response), not from
  the port's name or the model's text: a port whose spike raises the potential at first and lowers it later is told by the
  net area, and a shunting inhibition that depolarises a little counts as excitatory. Inhibitory ports are not in the rate
  sweep.
- **The current input is guessed:** the first continuous input port, else the parameter `I_e`. A model that takes its
  current some other way (a conductance port, a spike-driven current only) gets no pulse and no f-I curve. The unit is the
  unit of that port (shown); the automatic amplitudes assume pA with `C_m` in pF, `tau_m` in ms and `V_th`, `E_L` in mV.
- **The step is NESTML's Python target's, 0.1 ms by default.** Fast dynamics need a smaller step (a setting); the whole
  request is limited to 150 s (a setting of the characterisation: "Time limit of a run"), so a model with expensive dynamics and a fine step may time out.
- **Some official models fail in the generated code itself.** On 9.0.1: `hh_cond_exp_destexhe` (`random_normal` is not
  defined), `iaf_cond_beta` (`ln` is not defined); the models of the `inconclusive` list above produce no code at all. The tab
  reports the error as "cannot be simulated". The Hodgkin-Huxley family takes 10-35 s (generating the code dominates).
- **Switching to a model that was never run starts a simulation by itself** (a few seconds; 10-35 s for the
  Hodgkin-Huxley family) while the tab is open, and stops the run that is going for the model that was left (the worker is
  killed, nothing is kept of it). Only the runs that finished are kept in files; the quick figures of a run that was stopped
  are on the screen but not stored, so the model is run again the next time. The server runs two at a time (`WORKERS`), and never two of one model text.
- **A figure that is closed is not made and has no plot until it is opened**: a model switch, Run and a setting only make
  the open ones; a closed figure that was made keeps its plot (it is still right) until a setting it depends on changes.
  Opening a figure with no plot makes it at once. With all the figures closed Run says "Open a figure to make it".
- **A change of a setting makes a run by itself** (once charts are drawn): typing in a field and pressing Enter or leaving
  it. There is no Apply button and no delay: a field that is changed several times in a row makes several runs, each stopping
  the one before (what was finished is kept). A change in the train group also makes the sweep again when what the sweep
  takes from it changed (the rate, the weight, the seed), and the time step makes everything again.
- **The generated code of the models used last is kept** (8 models, under `<workspace>/.characterisation/generated/`, a few
  hundred kilobytes each for the Hodgkin-Huxley family): a model that is edited keeps one folder for each text it was run
  with until the oldest are pushed out.
- **The stored runs are files in the workspace** (`<workspace>/.characterisation/`, the 400 newest files, a run is up to six, about 100 kB each at most);
  they are never versioned or exported, and deleting the folder only costs the re-runs.
- **Not the NEST figures.** NESTML's own figures run the model in NEST; these run the generated Python code, so they can
  differ in details (the solver is the same, the event timing is the step grid).

## Diagram tab

- It draws what is written and never evaluates: an arrow means "this box uses that name". Names written in strings or
  built dynamically are not seen. `onReceive`/`onCondition` blocks are boxes of their own, not part of the update
  sequence. The steps of the update block are its top-level `if`/`else`/loops and statements; what is nested inside
  is a box each inside the group of its `if`/`else` (twenty at most; a nested `if` inside a body is one box, not a group). Arrows are laid out by dagre and may still cross each other in a crowded model, and an arrow
  that was routed before a box was moved by hand is not routed round the new place; use 100% and click a box or a line
  to see the whole text in the editor (the diagram has no tooltips). Boxes can be dragged, but their places are only kept while the model stays open (not saved).
