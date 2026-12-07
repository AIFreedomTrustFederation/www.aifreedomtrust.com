# Main reconciliation

Current main base: 0e8f0d2cf1e6e2a93b7f24cae121b620edd4def5
Previous verifier branch head: f44141ade341b8d8ff6a66ba977a6c62a61e70bd

This merge candidate preserves every current main blob and overlays only the verifier directory and its two workflows. The earlier separate shared-readiness probe and its scheduled workflow remain preserved in the branch parent history; they are excluded from this promotion to avoid activating another schedule. No public site changes are included. The branch-only review workflow now exercises a credential-free Wrangler dry-run in addition to existing tests. No production deployment is authorized by this commit. Confirm migration history, protected environment, recovery version and credential readiness before commissioning.
