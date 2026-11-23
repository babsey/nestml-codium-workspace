"""Shared test setup.

The spec folder in the user's home (``~/.local/share/nestml/model_specs``) must not leak into the tests: they would
pass or fail depending on what ``nestml-gen-spec`` once wrote there. So the whole run, collection included, gets an
empty folder of its own, which tests that want one of their own override with ``monkeypatch.setenv``.
"""

import os
import shutil
import tempfile

_SPECS = tempfile.mkdtemp(prefix="nestml-specs-")


def pytest_configure(config):
    os.environ["NESTML_SPECS_DIR"] = _SPECS


def pytest_unconfigure(config):
    shutil.rmtree(_SPECS, ignore_errors=True)
