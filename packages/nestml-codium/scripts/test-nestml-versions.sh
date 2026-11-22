#!/usr/bin/env bash
# Run the whole test suite against the BUILT wheels (not the source tree) in clean virtual environments,
# one per NESTML version. This checks the package as a user would install it, including its declared dependency
# on NESTML (the PyPI name of pynestml) and the editor assets shipped inside the wheel.
#
# usage:  packages/nestml-codium/scripts/test-nestml-versions.sh [VERSION ...]      default: 9.0.0 9.0.1
# env:    PYTHON=3.12   the Python used for the temporary environments
# Needs `uv` and network access (it installs NESTML and its dependencies from PyPI). Takes a few minutes.
set -euo pipefail
cd "$(dirname "$0")/../../.." # the repository root: the wheels are built from there

VERSIONS=("$@")
[ "${#VERSIONS[@]}" -gt 0 ] || VERSIONS=(9.0.0 9.0.1)
PY="${PYTHON:-3.12}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

SHOW_VERSIONS="import importlib.metadata as m
print('installed: NESTML', m.version('NESTML'), '| nestml-codium', m.version('nestml-codium'))"

echo "building wheels..."
uv build --quiet --package nestml-codium --out-dir "$WORK/dist"
uv build --quiet --package nestml-mcp-server --out-dir "$WORK/dist"

failed=()
for version in "${VERSIONS[@]}"; do
  echo
  echo "=================== NESTML $version"
  venv="$WORK/venv-$version"
  uv venv --quiet --python "$PY" "$venv"
  uv pip install --quiet --python "$venv/bin/python" "$WORK"/dist/*.whl "NESTML==$version" pytest httpx
  "$venv/bin/python" -c "$SHOW_VERSIONS"
  # running from the repository root puts the tests on the path but not packages/*/src: the installed wheels are used
  if ! "$venv/bin/python" -m pytest -q -p no:cacheprovider -W ignore::DeprecationWarning -rs; then
    failed+=("$version")
  fi
done

echo
if [ "${#failed[@]}" -eq 0 ]; then
  echo "all NESTML versions passed: ${VERSIONS[*]}"
else
  echo "FAILED on NESTML: ${failed[*]}"
  exit 1
fi
