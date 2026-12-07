#!/usr/bin/env python3
"""Roll the production Pages deployment back to the previous accepted deployment.

Used only after a failed promotion or a failed post-publication verification.
The snapshot is written by the promotion job before deployment, updated with the
new deployment after Wrangler succeeds, and is fail-closed: if the run did not
deploy production, this exits successfully without touching production.
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from cloudflare_pages_api import CloudflareError, rollback  # noqa: E402


def main() -> int:
    snapshot_path = Path("production-ids.json")
    if not snapshot_path.is_file():
        print("No production snapshot; this run did not deploy production.")
        return 0
    snapshot = json.loads(snapshot_path.read_text(encoding="utf-8"))
    if not snapshot.get("deployed"):
        print("Production was not deployed by this run; no rollback needed.")
        return 0
    previous = snapshot.get("previous") or {}
    current = snapshot.get("current") or {}
    if previous.get("id") and current.get("id") == previous["id"]:
        print("Production is already at the previous deployment; no rollback needed.")
        return 0
    if not previous.get("id"):
        print("ERROR no previous production deployment ID; cannot roll back.", file=sys.stderr)
        return 1
    try:
        token = os.environ.get("CLOUDFLARE_PAGES_API_TOKEN") or os.environ.get("CLOUDFLARE_API_TOKEN")
        result = rollback(os.environ["PAGES_PROJECT"], previous["id"], token=token)
    except CloudflareError as error:
        print(f"ERROR rollback failed: {error}", file=sys.stderr)
        return 1
    print(f"Rolled back to previous production deployment {previous['id']} ({previous.get('url')}); result {result.get('id')}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
