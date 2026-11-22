# Open questions

Decisions that are not made yet. Each has a suggested default so work can continue.

1. **Is the MCP App path needed?** nest-codium embeds the editor in Claude Desktop as an MCP App. Here the
   editor opens in the browser through a link. Default: skip until a client that needs it is in use.
2. **Which NESTML versions must be supported?** Measured with `scripts/test-nestml-versions.sh` (built wheels,
   clean environments): the whole suite passes on 8.2.0, 8.3.0, 9.0.0 and 9.0.1, so the declared `NESTML>=8.2`
   is true for the editor, the validator and the MCP server. BUT the shipped `iaf_psc_delta` example is for 9.x:
   NESTML 8 generates no code for it (its ODE unit check wants `refr_t' = -1000 ms / s`, which in 9.x is a
   countdown 1000x too fast), while our validator reports it clean on both. Decide: (a) keep `>=8.2` and accept
   that examples and library models are 9.x-style, or (b) raise the floor to `>=9.0` (recommended if the
   examples matter more than 8.x users; it removes a way to show "valid" for a model that cannot be generated).
   Default until decided: keep `>=8.2`, mark the example as 9.x-only (done).
3. **Should the app generate code?** A `generate_code` tool (NEST target) needs the NEST simulator and a
   build toolchain, and creates files on disk. Default: add it later as an opt-in tool with an approval step,
   like `run_simulation` in nest-mcp-server.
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
