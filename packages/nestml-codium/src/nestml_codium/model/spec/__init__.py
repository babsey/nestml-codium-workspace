"""The NESTML language spec: one generated, versioned description of the language, and what reads it.

- ``generate.py`` runs in the NESTML interpreter and reads the installed NESTML; ``build.py`` merges the docs into it;
  ``cli.py`` is ``nestml-gen-spec`` (it writes to ``~/.local/share/nestml/model_specs``); ``load.py`` loads and checks
  the specs there and the snapshots shipped in ``data/``.
- ``completions.py`` turns the spec into completion, hover and the highlighter's vocabulary; ``descriptions.py`` holds
  the hand-written texts of keywords and blocks.

Plan and open steps: ``plans/language-spec.md``.
"""
