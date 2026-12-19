#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
mkdir "$work/bin" "$work/repo"
cat > "$work/bin/gh" <<'MOCK'
#!/usr/bin/env bash
[[ "$1 $2" == "api repos/fixture/repo/commits/$MOCK_COMMIT/pulls" ]] || exit 99
[[ "$MOCK_RC" == 0 ]] || exit "$MOCK_RC"
printf '%s' "$MOCK_PULLS" | jq -r "$4"
MOCK
chmod +x "$work/bin/gh"
export PATH="$work/bin:$PATH" GITHUB_REPOSITORY=fixture/repo
export GITHUB_OUTPUT="$work/output" GITHUB_STEP_SUMMARY="$work/summary"
cd "$work/repo"
git init -q -b main . && git config user.email t@t && git config user.name t
mkdir -p .github/federation-mcp-candidate docs
echo a > .github/federation-mcp-candidate/x && git add -A && git commit -qm gateway
gateway=$(git rev-parse HEAD)
echo b > docs/handoff && git add -A && git commit -qm docs
export GITHUB_SHA=$(git rev-parse HEAD) MOCK_COMMIT=$gateway
check() {
  export MOCK_PULLS=$1 MOCK_RC=$2
  local expected_rc=$3 rc=0
  : > "$GITHUB_OUTPUT"; : > "$GITHUB_STEP_SUMMARY"
  bash "$root/scripts/mcp_reviewed_gateway.sh" >/dev/null 2>&1 || rc=$?
  [[ "$rc" == "$expected_rc" ]] || { echo "fixture failed: $1 rc=$rc"; exit 1; }
}
check '[{"number":7,"merged_at":"2026-12-15T00:00:00Z","base":{"ref":"main"}}]' 0 0
grep -qx "reviewed_commit=$gateway" "$GITHUB_OUTPUT" && grep -qx reviewed_pr=7 "$GITHUB_OUTPUT"
check '[]' 0 1
check '[{"number":8,"merged_at":null,"base":{"ref":"main"}}]' 0 1
check '[{"number":9,"merged_at":"2026-12-15T00:00:00Z","base":{"ref":"dev"}}]' 0 1
check '' 1 1
GITHUB_SHA=malformed check '[]' 0 1
# Shared guard, verifier profile: its own paths decide, not the gateway's.
mkdir -p .github/federation-verifier-candidate
echo v > .github/federation-verifier-candidate/x && git add -A && git commit -qm verifier
verifier=$(git rev-parse HEAD)
echo c > docs/handoff && git add -A && git commit -qm docs2
export GITHUB_SHA=$(git rev-parse HEAD) MOCK_COMMIT=$verifier MOCK_PULLS='[{"number":11,"merged_at":"2026-12-19T00:00:00Z","base":{"ref":"main"}}]' MOCK_RC=0
: > "$GITHUB_OUTPUT"
bash "$root/scripts/reviewed_provenance.sh" verifier >/dev/null 2>&1
grep -qx "reviewed_commit=$verifier" "$GITHUB_OUTPUT" && grep -qx reviewed_pr=11 "$GITHUB_OUTPUT"
rc=0; bash "$root/scripts/reviewed_provenance.sh" unknown >/dev/null 2>&1 || rc=$?
[[ "$rc" == 1 ]] || { echo "unknown profile not refused"; exit 1; }
echo '8 reviewed-history fixtures passed'
