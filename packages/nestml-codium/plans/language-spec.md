# Plan: a machine-readable spec of the NESTML language

Goal: one generated, versioned description of the language that completion, hover, syntax highlighting and the MCP
server all read, instead of the hand-written tables in `model/spec/completions.py` and the copies in
`ui/src/nestml-language.ts`.

## Decisions (made with the user's go-ahead on the recommended defaults)
- Scope: vocabulary only (keywords, blocks, types, units, functions, variables, operators). No grammar rules.
- Units are stored as base names plus prefixes (`prefixed: {base: "si" | [prefix, ...]}`), not as 3775 literals;
  `expand_units` rebuilds the exact set and the generator checks that it does.
- pynestml wins where it and the docs disagree; every difference is listed in `discrepancies`.

## Sources
- pynestml (after `init_predefined()`): 34 predefined functions with parameter and return types, 3775 units, the
  variables `t`, `e`, `pi`, and the lexer's keywords and operators. The generated lexer's `literalNames` and
  `symbolicNames` are not aligned by index, so each literal is lexed to find its token (`model/spec/generate.py`).
- The fetched docs (`functions.md`): descriptions and signatures of functions and variables.
- Curated: the descriptions of keywords and blocks (`model/spec/descriptions.py`; the docs have no table).

## Steps
1. DONE: the format. `model/spec/load.py` (`validate_spec`, `load_spec`) and the section list in `model/spec/build.py`;
   a snapshot is `spec/data/nestml-<version>.json`, `spec_version` 1.
2. DONE: the generator and builder. `model/spec/generate.py` runs in the NESTML interpreter, `model/spec/build.py` merges the docs,
   `nestml-gen-spec [--check]` writes or checks the spec in `~/.local/share/nestml/model_specs` (`--shipped`: the
   snapshots in the package; `--check` compares only what pynestml decides, so it
   needs neither network nor fetched docs). First findings at 9.0.1: `pow` exists but is undocumented, the docs
   list `inf` as a variable while NESTML lexes it as a keyword, `@homogeneous` and `@heterogeneous` have no description.
3. DONE: snapshot for 9.0.0 (generated with a 9.0.0 interpreter and the 9.0.0 docs; it equals the 9.0.1 one apart from
   the versions). The docs fetcher now also finds the 9.0.0 language reference, which lives in a folder. `check-all.sh
   --matrix` runs `tests/test_spec.py` on both versions, so the snapshot check runs for both.
4. PARTLY DONE: the consumers. DONE: `complete()` and `hover()` read the spec (descriptions moved to
   `model/spec/descriptions.py`; units: 200 common SI names, case-sensitive; `pow` offered). `search_syntax` and the
   `/api/completions` route use them, so they follow. DONE: `nestml-language.ts` takes its blocks, keywords, types,
   boolean literals and units from `GET /api/vocabulary` (not the whole spec: the highlighter needs five word lists;
   the unit list is the completion's, and a one-letter unit is coloured only where a unit can stand). DONE: MCP
   resources `nestml://spec` and `nestml://spec/{section}` (`WorkbenchCore.spec`).
5. TODO: drift checks in `check-all.sh` (snapshot current for the installed version; a stale one fails).
6. DONE for completion and hover: `THINGS_TO_KNOW.md`, `LIMITATIONS.md`; `FUNCTIONS`/`VARIABLES` are gone.

## Open
- Add the missing descriptions (`@homogeneous`, `@heterogeneous`), or keep them as a known discrepancy.
- Offer `pow` in completion although it is undocumented? (NESTML accepts it, so the plan says yes.)
