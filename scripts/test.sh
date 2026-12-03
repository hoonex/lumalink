#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
for script in dist/*.js; do node --check "$script"; done
count=0
for script in tests/*.cjs; do
  case "$script" in
    tests/replay-optical.cjs) continue ;;
    tests/field-matrix.cjs) [[ ${1-} == --field ]] || continue ;;
  esac
  node "$script"
  count=$((count+1))
done
printf 'PASS: %d test scripts\n' "$count"
