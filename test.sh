#!/usr/bin/env bash
# Everything that must stay green: engine scripts, unit tests, a synthetic
# camera run through the real page, and a re-read of the page's own canvas.
set -euo pipefail
cd "$(dirname "$0")"
bash scripts/test.sh
if command -v python3 >/dev/null 2>&1; then
  python3 tools/grid_sender_shots.py >/dev/null
  python3 tools/grid_canvas_check.py qa/grid3/canvas
  python3 tools/grid_camera_e2e.py
else
  echo "python3 not found: skipped browser camera checks"
fi
