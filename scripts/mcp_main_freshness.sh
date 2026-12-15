#!/usr/bin/env bash
# Read-only exact-head guard. A stale automatic release is superseded, not deployed.
set -euo pipefail
: "${GITHUB_OUTPUT:?}" "${GITHUB_STEP_SUMMARY:?}" "${GITHUB_REPOSITORY:?}" "${GITHUB_SHA:?}" "${GITHUB_EVENT_NAME:?}"
[[ "$GITHUB_SHA" =~ ^[0-9a-f]{40}$ ]] || exit 1
case "$GITHUB_EVENT_NAME" in push|workflow_dispatch) ;; *) exit 1 ;; esac
if ! head=$(gh api "repos/$GITHUB_REPOSITORY/commits/main" --jq .sha); then
  echo '::error::Cannot verify current main; release blocked.' >&2
  exit 1
fi
[[ "$head" =~ ^[0-9a-f]{40}$ ]] || { echo '::error::Invalid main revision; release blocked.' >&2; exit 1; }
if [[ "$head" == "$GITHUB_SHA" ]]; then
  echo 'current=true' >> "$GITHUB_OUTPUT"
  exit 0
fi
echo 'current=false' >> "$GITHUB_OUTPUT"
if [[ "$GITHUB_EVENT_NAME" == workflow_dispatch ]]; then
  echo '::error::Manually approved revision is no longer main; obtain fresh approval.' >&2
  exit 1
fi
printf 'Superseded before deployment: main is now %s. No Worker mutation authorized.\n' "$head" >> "$GITHUB_STEP_SUMMARY"
