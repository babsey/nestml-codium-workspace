"""The checks of a model, done by NESTML itself in separate processes (pynestml keeps global state and can crash).

- Validation: ``checker.py`` (one process per check, the reference), ``warm.py`` (a long-lived worker for the editor),
  ``worker.py`` (the process they run).
- Code generation: ``generation.py`` and ``generate_worker.py`` ask NESTML to generate code, which finds errors that
  validation cannot (for example ODE unit mismatches).
"""
