# Plan: a machine-readable spec of the NESTML language

Goal: one generated, versioned description of the language that completion, hover, syntax highlighting and the MCP
server all read, instead of the hand-written tables in `knowledge/completions.py` and the copies in
`ui/src/nestml-language.ts`.

## Decisions (made with the user's go-ahead on the recommended defaults)
- Scope: vocabulary only (keywords, blocks, types, units, functions, variables, operators). No grammar rules.
- Units are stored as base names plus prefixes (`prefixed: {base: "si" | [prefix, ...]}`), not as 3775 literals;
  `expand_units` rebuilds the exact set and the generator checks that it does.
- pynestml wins where it and the docs disagree; every difference is listed in `discrepancies`.

## Sources
- pynestml (after `init_predefined()`): 34 predefined functions with parameter and return types, 3775 units, the
  variables `t`, `e`, `pi`, and the lexer's keywords and operators. The generated lexer's `literalNames` and
  `symbolicNames` are not aligned by index, so each literal is lexed to find its token (`spec/generate.py`).
- The fetched docs (`functions.md`): descriptions and signatures of functions and variables.
- Curated: the descriptions of keywords and blocks (still in `knowledge/completions.py`; the docs have no table).

## Steps
1. DONE: the format. `spec/load.py` (`validate_spec`, `load_spec`) and the section list in `spec/build.py`;
   a snapshot is `spec/data/nestml-<version>.json`, `spec_version` 1.
2. DONE: the generator and builder. `spec/generate.py` runs in the NESTML interpreter, `spec/build.py` merges the docs,
   `nestml-gen-spec [--check]` writes or checks the snapshot (`--check` compares only what pynestml decides, so it
   needs neither network nor fetched docs). First findings at 9.0.1: `pow` exists but is undocumented, the docs
   list `inf` as a variable while NESTML lexes it as a keyword, `@homogeneous` and `@heterogeneous` have no description.
3. TODO: snapshot for 9.0.0 (needs an interpreter with that version; the `--matrix` wheels have one) and make
   `check-all.sh --matrix` run `nestml-gen-spec --check` for both.
4. TODO: switch the consumers. `complete()` and `hover()` read the spec (move the curated descriptions into
   `spec/descriptions.py` first, so the spec build no longer imports `knowledge`); `nestml-language.ts` takes its
   keyword, type and unit sets from `GET /api/spec`; MCP resource `nestml://spec`; `search_syntax` reads it.
   Decide what completion offers for the 3775 units (all, or the prefixed forms of the common ones only).
5. TODO: drift checks in `check-all.sh` (snapshot current for the installed version; a stale one fails).
6. TODO: docs (`THINGS_TO_KNOW.md`, `LIMITATIONS.md`), and retire `FUNCTIONS`/`VARIABLES` in `completions.py` once
   nothing reads them.

## Open
- Add the missing descriptions (`@homogeneous`, `@heterogeneous`), or keep them as a known discrepancy.
- Offer `pow` in completion although it is undocumented? (NESTML accepts it, so the plan says yes.)
