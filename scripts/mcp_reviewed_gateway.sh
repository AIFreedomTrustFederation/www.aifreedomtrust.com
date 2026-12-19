#!/usr/bin/env bash
# Gateway release provenance guard. The shared logic and its limits are in
# scripts/reviewed_provenance.sh.
set -euo pipefail
exec bash "$(dirname "$0")/reviewed_provenance.sh" mcp
