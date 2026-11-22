#!/usr/bin/env bash
# Run every check this repository has, print what passed and failed, and exit non-zero if anything failed.
#
# usage: packages/nestml-codium/scripts/check-all.sh [--e2e] [--matrix] [--all]
#   (default)  quick, about a minute: ruff (lint and format), the Python tests, the UI checks (Prettier, types,
#              unit tests) and that the committed editor bundle matches the UI source
#   --e2e      also the browser tests (pnpm e2e; needs a Chromium, see README)
#   --matrix   also the whole suite against the built wheels on each supported NESTML
#              (test-nestml-versions.sh next to this file; about 2 minutes, needs network)
#   --all      --e2e and --matrix
# Every step runs even if an earlier one failed, so one run shows everything that is wrong.
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)" # the folder this script lives in
cd "$here/../../.." # the repository root: every check runs from there
UI=packages/nestml-codium/ui

want_e2e=0
want_matrix=0
for arg in "$@"; do
  case "$arg" in
    --e2e) want_e2e=1 ;;
    --matrix) want_matrix=1 ;;
    --all) want_e2e=1; want_matrix=1 ;;
    -h | --help) sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown option: $arg (try --help)" >&2; exit 2 ;;
  esac
done

names=()
results=()
times=()

step() { # step "name" command...
  local name="$1"
  shift
  echo
  echo "=== $name"
  local start=$SECONDS
  "$@"
  local code=$?
  names+=("$name")
  times+=("$((SECONDS - start))")
  if [ "$code" -eq 0 ]; then
    results+=("PASS")
  else
    results+=("FAIL")
    echo "--- $name failed (exit $code)"
  fi
}

ui() { # run a command in the UI folder, with a clear message when Node is not set up
  if ! command -v pnpm >/dev/null 2>&1; then
    echo "pnpm not found: install Node.js and pnpm, then run 'pnpm install' in $UI" >&2
    return 127
  fi
  if [ ! -d "$UI/node_modules" ]; then
    echo "run 'pnpm install' in $UI first" >&2
    return 1
  fi
  (cd "$UI" && "$@")
}

total_start=$SECONDS
step "ruff lint" uv run ruff check .
step "ruff format" uv run ruff format --check .
step "python tests" uv run pytest -q
step "ui format, types, unit tests" ui pnpm check
step "ui bundle matches the source" ui pnpm build:check
[ "$want_e2e" -eq 1 ] && step "browser tests" ui pnpm e2e
[ "$want_matrix" -eq 1 ] && step "NESTML versions (built wheels)" "$here/test-nestml-versions.sh"

echo
echo "================ summary"
failed=0
for i in "${!names[@]}"; do
  printf '%-5s %-36s %5ss\n' "${results[$i]}" "${names[$i]}" "${times[$i]}"
  [ "${results[$i]}" = "FAIL" ] && failed=1
done
echo "total: $((SECONDS - total_start))s"
if [ "$failed" -eq 0 ]; then
  echo "all checks passed"
else
  echo "SOME CHECKS FAILED"
  exit 1
fi
