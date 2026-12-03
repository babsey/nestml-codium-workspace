# Open questions

Decisions that are not made yet. Each has a suggested default so work can continue.

1. **Is the MCP App path needed?** nest-codium embeds the editor in Claude Desktop as an MCP App. Here the
   editor opens in the browser through a link. Default: skip until a client that needs it is in use.
2. **Which NESTML versions must be supported?** DECIDED: `NESTML>=9.0`. Reason: the editor, validator and MCP server
   passed on 8.2.0 and 8.3.0 too, but the shipped `iaf_psc_delta` example generates no code on NESTML 8 (its ODE
   unit check wants `refr_t' = -1000 ms / s`, which in 9.x is a countdown 1000x too fast), and the validator reports
   such a model clean on both, because it does not run the ODE unit check that code generation does. Supporting 8.x
   would mean showing "valid" for models that cannot be generated. Still open: what to do when a newer major
   version appears (nothing above 9.0.1 has been tested). The browser editor shows the `supported` warning too, in the banner
   under the header (`#environment-banner`, checked in `e2e/generation.mjs`), as does the MCP `get_nestml_environment` report.
3. **Should the app generate code?** PARTLY DONE: the generation *check* exists (Python target, on demand, see
   LIMITATIONS). Still open: a `generate_code` tool for the NEST target, which needs the NEST simulator and a build
   toolchain and creates files on disk (default: an opt-in tool with an approval step, like `run_simulation` in
   nest-mcp-server); and whether the check could also try NEST's own generator without building, to remove the
   Python target's false "inconclusive" results (not tried: NEST's generator also runs a build step).
   Also open: show the generation result in the live findings panel instead of a separate dialog, and run it
   automatically on Save when the live check is clean (it is slow, so probably not).
4. **Should saving require a clean validation?** Today any text is saved. Default: keep, because drafts with
   errors are useful, and let `validated` carry the signal.
5. **One model per file, or several?** NESTML allows several models in a compilation unit; the workspace
   stores one text per id. Default: keep one text per id and document it.
6. **Should models be importable from, and exportable to, normal `.nestml` files on disk?** Default: yes,
   as a `--workspace` directory that already contains `<id>/<id>_vN.nestml` files; a plain "open file" is a
   separate feature.
7. **Validation speed: partly decided.** Done: a long-lived worker plus a result cache (see THINGS_TO_KNOW).
   Still open: a pool of workers for parallel checks, an idle timeout to free the worker's memory, and a
   cheaper syntax-only check for live feedback (not worth it so far: the lexer is about half the cost).
8. **Should the vocabulary come from pynestml?** `predefined_units.py` and `predefined_functions.py` hold the
   real units and functions. Default: generate the Python and TypeScript tables from them at build time so
   they cannot drift.
9. **A real grammar for highlighting?** A Lezer grammar would give structure-aware highlighting and folding.
   Default: not worth it until the tokenizer's mistakes become a real problem.
10. **Default port and token handling.** The CLI uses 8766 (nest-codium uses 8765). The token is in the URL
    and kept in `sessionStorage`. Default: keep; revisit if the link is ever shared outside the machine.
11. **Where should these documents live?** They are in `packages/nestml-codium/` and describe both
    packages. Default: leave there; move the MCP-specific points to `packages/nestml-mcp-server/` if that
    package grows its own docs.
12. **Hook friction.** A project hook blocks first-time file writes until facts are stated. Default: ask the
    owner to add this project to `GATEGUARD_EXEMPT_GLOBS`.
13. **Characterisation: how far should it go?** The tab makes eight figures for one neuron in three views (see LIMITATIONS): the
    NESTML model pages' three and the spike train (Poisson, regular, bursting), the rate sweep, the ramp, the noisy current and a screen
    of one parameter.
    Open: noise beyond an input current (Ornstein-Uhlenbeck, synaptic), burst settings, a mix of trains, two parameters at once
    (a grid), a second neuron or a synapse in the loop. Default: keep it to these figures until someone needs more.
14. **Should a run start by itself when the model is switched?** Today it does, once charts have been asked for (and
    the stored run is shown at once when there is one). The cost is a few seconds of CPU per unrun model (10-35 s for
    the Hodgkin-Huxley family). Default: keep, with the first open of the tab waiting for Run; revisit if it gets in the
    way on slow models (an option "Run by itself" in the settings).
15. **Where should the stored runs live, and for how long?** Now `<workspace>/.characterisation/`, the 400 newest files (a run is up to six),
    never versioned or exported. Default: keep; a result could instead be kept next to the version it was made for
    (`<id>_vN.run.json`) so that a saved version carries its figures.
16. **How should the onset current be measured?** DONE: it is measured (`onset.py`): the formula is the first guess, two
    runs 1 % above and below confirm it (a leaky neuron: 2 short runs), else a search between a current that does not
    make the neuron fire and one that does (about 10 to 12 runs of 300 ms, stopped at the first spike). Still open:
    the time to the first spike near the onset is long, so a measured value is a hair above the true one (below the
    1 pA resolution of the fine steps); a neuron with a slow adaptation may fire only after the 300 ms (its onset is then
    too high); a neuron that fires with no current has no onset.
17. **Which NESTML models can the Python target simulate?** On 9.0.1 five official neurons produce no code and two
    produce code that does not run (`random_normal`, `ln` are not defined). Default: report it ("cannot be
    simulated") and wait for NESTML; a workaround would be to run those with the NEST target when NEST is installed.

## Risks

Things that can go wrong and are not fixed yet. Each has what limits the damage today.

- **Two slow models still fill both workers.** Two characterisations run at once (`WORKERS`); a third waits, a model with the same text
  as a running one waits for it, and a switch of model cancels the run. A user with several browser tabs on slow models (the
  Hodgkin-Huxley family, 10-35 s each) can still queue behind two of them. Limit: the cancel kills the worker's process group, and
  the wait is cancelled too. Fix if it matters: a setting for the number of workers, or a priority for the model on the screen.
- **A new setting that is missing from `PART_KEYS` serves stale parts.** A test checks that every setting is in some
  part, not that it is in the right one. Limit: that test; review new settings against the figures that use them.
- **The UI tests depend on timing of the `toggle` event and the stream.** The e2e suite (127 checks for this tab, 447 in all) was
  flaky until its waits were made explicit (`started`, `idle`, `settle`). Limit: the helpers; a new check must use them. Since the views
  (only the shown view is made) a check on a figure must also show its view first (`show(part)`). Chromium itself sometimes dies in a
  long run ("Target crashed", in a different place each time, about one run in three on the development machine; not reproduced as a
  loop in the page): the browser is started with `--disable-gpu --disable-dev-shm-usage`, and a rerun is the cure.
- **The generated code runs in the worker with the user's rights.** It comes from NESTML for a model text the user
  wrote or imported (library models from GitHub). Limit: own process per call, killed on timeout, never imported in the
  server; there is no sandbox beyond that.
- **The time limit works between points and is not an estimate.** A long figure (sweep, f-I curve, screen) stops at its limit (30 s, a
  setting) and the others go on; the whole run still stops at 150 s, and the onset search (10-12 runs of 300 ms, for the pulse, ramp,
  noise, curve and the screen's rate) and the quick figures have no limit of their own. A Hodgkin-Huxley model takes 10-35 s for the full
  set at the default settings, so two slow figures plus the rest can still pass 150 s. Limit: the parts are kept one by one, so a later run
  only makes the rest, but a stopped figure is made again whole. Fix if it matters: an estimate shown before Run, a figure that goes on from
  its points, or a limit for the whole run that is a setting.
- **Some settings are numbers where a choice would be clearer.** The train kind is 0, 1 or 2 in a number field. Limit: the label says
  what each number is, and the server checks the range. A selector now exists for a setting (`kind: "choice"` in `SETTINGS`, used by
  the screen's measure): the train kind can move to it when it is touched next.
- **The parameter screen writes into a neuron that is already made.** The value goes into `P_` and the internals are made again, but the
  state keeps its initial values, and a model whose constructor uses a parameter in some other way is not followed. Limit: the figure is
  honest about it only in `LIMITATIONS.md`; a result that looks flat for a parameter that surely matters is the sign. Fix if it matters:
  make the neuron again from a model text with the parameter changed (a generation for each value: seconds each).
- **The defaults of the noise and the ramp assume a leaky membrane.** Mean 0.8x and standard deviation 0.3x the onset, ramp to 2x: for a neuron
  with a slow membrane or strong adaptation the noise may not make it fire, or the ramp may be too fast to show the onset. Limit: every
  default can be set; the figure says the numbers it used.
