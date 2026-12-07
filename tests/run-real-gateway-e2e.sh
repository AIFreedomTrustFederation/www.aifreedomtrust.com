#!/usr/bin/env bash
# Real end-to-end: the desktop (staged, with _headers/CSP) ↔ the real AIFT-Runtime
# Aetherion gateway (aetherion-gateway/1) ↔ a real llama.cpp model, all on loopback.
# Nothing here is run by CI. Requires an Aetherion install made by the
# AIFT-Runtime bootstrap CLI (PR #22) in $AETHERION_HOME, e.g.:
#   aetherion-bootstrap --home "$AETHERION_HOME" install --manifest <runtime.json> \
#     --manifest runtime/bootstrap/manifests/aetherion-models.v1.json --model qwen2.5-0.5b-instruct-q4km
# (AIFT_BROWSER_TEST may point at a copy of tests/aift-os-phase2-browser.mjs next to a playwright install.)
# Usage: AIFT_RUNTIME_DIR=<AIFT-Runtime checkout> AETHERION_HOME=<home> tests/run-real-gateway-e2e.sh [artifacts-dir]
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
OUT=${1:-$ROOT/artifacts/aift-os/real-gateway}
SITE_PORT=${SITE_PORT:-4179}
UPSTREAM_PORT=${UPSTREAM_PORT:-18081}
: "${AIFT_RUNTIME_DIR:?set AIFT_RUNTIME_DIR}" "${AETHERION_HOME:?set AETHERION_HOME}"
mkdir -p "$OUT"; CODE="$OUT/pairing-code"; : > "$CODE"
WORK=$(mktemp -d)
cleanup() { kill "${WATCH_PID:-}" "${SITE_PID:-}" 2>/dev/null || true; kill -TERM "${GW_PID:-}" 2>/dev/null || true; sleep 2; rm -rf "$WORK"; }
trap cleanup EXIT
python3 "$ROOT/scripts/stage_public_site.py" --out "$WORK/_site" >/dev/null
node "$ROOT/tests/serve-with-headers.mjs" "$WORK/_site" "$SITE_PORT" >"$OUT/site.log" 2>&1 & SITE_PID=$!
# The gateway prints the one-time pairing code on stderr (the "device" side); copy it to $CODE.
"$AIFT_RUNTIME_DIR/runtime/bootstrap/aetherion-bootstrap" --home "$AETHERION_HOME" serve \
  --allow-origin "http://127.0.0.1:$SITE_PORT" --upstream-port "$UPSTREAM_PORT" >"$OUT/gateway.log" 2>"$OUT/gateway.err" & GW_PID=$!
( while sleep 0.3; do c=$(grep -oE 'Code: [0-9]{6}' "$OUT/gateway.err" 2>/dev/null | tail -n 1 | cut -d' ' -f2 || true); [ -n "$c" ] && printf '%s' "$c" > "$CODE"; done ) & WATCH_PID=$!
for i in $(seq 1 180); do grep -q '"event": "serving"' "$OUT/gateway.log" 2>/dev/null && break; kill -0 "$GW_PID" 2>/dev/null || { cat "$OUT/gateway.err"; exit 1; }; sleep 1; done
grep -q '"event": "serving"' "$OUT/gateway.log" || { echo "gateway did not start"; exit 1; }
curl -fsS "http://127.0.0.1:8796/aetherion/v1/status" | tee "$OUT/status-before.json"; echo
AIFT_OS_BASE="http://127.0.0.1:$SITE_PORT/" AIFT_OS_ARTIFACTS="$OUT" AIFT_GATEWAY_CODE_FILE="$CODE" AIFT_GATEWAY_REAL=1 \
  node "${AIFT_BROWSER_TEST:-$ROOT/tests/aift-os-phase2-browser.mjs}" | tee "$OUT/run.txt"
