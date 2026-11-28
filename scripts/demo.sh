#!/usr/bin/env bash
# Curl the VoiceOR demo. The arm finishes itself after TASK_TIMEOUT_MS (default 6s)
# when no browser posts /api/robot/complete, so this runs with or without the 3D scene.
set -euo pipefail

BASE="${BASE_URL:-http://localhost:3000}"
SLEEP="${SLEEP:-1.2}"
HANDOFF_WAIT="${HANDOFF_WAIT:-6.5}"
LOG="$(mktemp)"
trap 'rm -f "$LOG"' EXIT

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }

run_text() {
  local text="$1"
  say "» $text"
  local payload
  payload="$(python3 -c 'import json,sys; print(json.dumps({"text": sys.argv[1]}))' "$text")"
  local response
  response="$(curl -sS -X POST "$BASE/api/text" -H 'Content-Type: application/json' --data "$payload")"
  printf '%s\n' "$response" | python3 -c 'import json,sys; data=json.load(sys.stdin); print(("OK  " if data.get("ok") else "NO  ") + data.get("message",""))' | tee -a "$LOG"
  sleep "$SLEEP"
}

if ! curl -sf "$BASE/api/state" >/dev/null; then
  echo "Bridge server isn't running at $BASE. Start it with npm run dev." >&2
  exit 1
fi

say "Reset the case"
run_text "reset all"

say "Prelim — imaging"
run_text "Pull up Jordan's CT from Tuesday."
run_text "Go to the middle."
run_text "Zoom into the upper right."
run_text "Switch to soft tissue window."
run_text "Show the overlay."
run_text "Go forward ten slices."

say "Prelim — handoff, then a request while the arm is busy"
run_text "Hand me the scalpel."
run_text "Hand me the forceps."
say "Waiting ${HANDOFF_WAIT}s for the handoff to finish"
sleep "$HANDOFF_WAIT"

say "Prelim — stop, count, the line judges should hear"
run_text "Stop!"
run_text "Count instruments."

say "Finals extras — X-ray, return, full count"
run_text "Show me today's chest X-ray."
run_text "Return the scalpel."
say "Waiting ${HANDOFF_WAIT}s for the return to finish"
sleep "$HANDOFF_WAIT"
run_text "Count instruments."
run_text "Reset."

say "Reset all before the next judge"
run_text "reset all"

require() {
  if ! grep -F -q "$1" "$LOG"; then
    echo "Demo did not produce: $1" >&2
    exit 1
  fi
}

require "Opening the CT abdomen from Tuesday."
require "Zoomed into the upper right."
require "Soft tissue window."
require "Overlay on."
require "Handing scalpel to surgeon."
require "Still handing the scalpel, ask again in a moment."
require "6 of 7 on the tray. Scalpel is with the surgeon."
require "Opening the chest X-ray from today."
require "All 7 instruments accounted for."
require "Reset. Ready for the next case."

say "Demo script finished."
