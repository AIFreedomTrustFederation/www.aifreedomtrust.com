#!/usr/bin/env bash
# Read-only provenance guard shared by Federation Worker releases, in place of a
# hand-set approved-SHA variable. Usage: reviewed_provenance.sh <mcp|verifier>
# The newest first-parent main commit that changed the service, its commissioning
# file or its release scripts must have arrived through a merged pull request
# into main. A direct push to any of those files blocks every release of that
# service until the change comes back through a pull request.
# Limit: this proves the change went through a pull request and main's required
# checks. It does not prove independent approval: the "Protect main" ruleset has
# no review requirement and repository admins may bypass it. The independent
# human gate is the production environment's required reviewers.
set -euo pipefail
: "${GITHUB_OUTPUT:?}" "${GITHUB_STEP_SUMMARY:?}" "${GITHUB_REPOSITORY:?}" "${GITHUB_SHA:?}"
[[ "$GITHUB_SHA" =~ ^[0-9a-f]{40}$ ]] || exit 1
shared=(scripts/reviewed_provenance.sh)
case "${1:-}" in
  mcp)
    label=gateway
    paths=(.github/federation-mcp-candidate scripts/mcp_acceptance.py scripts/real_inbox_adapter.py
      scripts/production_inbox_acceptance.py scripts/fiam_inbox_ci.py scripts/mcp_main_freshness.sh
      scripts/mcp_commissioning.py scripts/mcp_reviewed_gateway.sh .github/workflows/federation-mcp-deploy.yml) ;;
  verifier)
    label=verifier
    paths=(.github/federation-verifier-candidate scripts/verifier_commissioning.py
      .github/workflows/federation-verifier-deploy.yml) ;;
  *) echo '::error::Unknown release profile; release blocked.' >&2; exit 1 ;;
esac
changed=$(git log -1 --first-parent --format=%H "$GITHUB_SHA" -- "${paths[@]}" "${shared[@]}")
[[ "$changed" =~ ^[0-9a-f]{40}$ ]] || { echo "::error::Cannot find the last $label change; release blocked." >&2; exit 1; }
if ! pr=$(gh api "repos/$GITHUB_REPOSITORY/commits/$changed/pulls" \
    --jq '[.[] | select(.merged_at != null and .base.ref == "main") | .number] | first // empty'); then
  echo "::error::Cannot verify how the last $label change reached main; release blocked." >&2
  exit 1
fi
if ! [[ "$pr" =~ ^[0-9]+$ ]]; then
  echo "::error::${label^} change $changed reached main without a merged pull request; release blocked." >&2
  exit 1
fi
echo "reviewed_commit=$changed" >> "$GITHUB_OUTPUT"
echo "reviewed_pr=$pr" >> "$GITHUB_OUTPUT"
printf 'Provenance: last %s change %s reached main through merged pull request #%s (not proof of independent approval).\n' "$label" "$changed" "$pr" >> "$GITHUB_STEP_SUMMARY"
