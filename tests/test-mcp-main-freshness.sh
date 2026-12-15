#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
export PATH="$work:$PATH" GITHUB_REPOSITORY=fixture/repo GITHUB_SHA=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
export GITHUB_OUTPUT="$work/output" GITHUB_STEP_SUMMARY="$work/summary"
cat > "$work/gh" <<'MOCK'
#!/usr/bin/env bash
[[ "$*" == 'api repos/fixture/repo/commits/main --jq .sha' ]] || exit 99
printf '%s\n' "$MOCK_HEAD"
exit "$MOCK_RC"
MOCK
chmod +x "$work/gh"
check() {
  export GITHUB_EVENT_NAME=$1 MOCK_HEAD=$2 MOCK_RC=$3
  local expected_rc=$4 expected_output=$5 rc=0
  : > "$GITHUB_OUTPUT"; : > "$GITHUB_STEP_SUMMARY"
  bash "$root/scripts/mcp_main_freshness.sh" >/dev/null 2>&1 || rc=$?
  [[ "$rc" == "$expected_rc" && "$(cat "$GITHUB_OUTPUT")" == "$expected_output" ]]
}
other=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
check push "$GITHUB_SHA" 0 0 current=true
check workflow_dispatch "$GITHUB_SHA" 0 0 current=true
check push "$other" 0 0 current=false
grep -q 'No Worker mutation authorized' "$GITHUB_STEP_SUMMARY"
check workflow_dispatch "$other" 0 1 current=false
check push '' 1 1 ''
check push malformed 0 1 ''
check pull_request "$GITHUB_SHA" 0 1 ''
echo '7 freshness fixtures passed'
