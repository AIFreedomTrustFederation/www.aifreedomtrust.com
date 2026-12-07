#!/usr/bin/env python3
"""Write release.json into a staged site so production can prove what it serves.

release.json records the commit being deployed and the SHA-256 of every staged
file, keyed by its path from the site root. scripts/verify_production.py
fetches it from production (it is never cached: see _headers) and compares
every canonical page it checks against these hashes.

Usage: python scripts/stamp_release.py --site _site --commit <sha> [--ref main]
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

SCHEMA = "aift.release/1"


def file_hashes(site: Path) -> dict[str, str]:
    hashes = {}
    for path in sorted(site.rglob("*")):
        if path.is_file() and path.name != "release.json":
            hashes[path.relative_to(site).as_posix()] = hashlib.sha256(path.read_bytes()).hexdigest()
    return hashes


def stamp(site: Path, commit: str, ref: str, built_at: str | None = None) -> dict:
    release = {
        "schema": SCHEMA,
        "commit": commit,
        "ref": ref,
        "built_at": built_at or datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
        "files": file_hashes(site),
    }
    (site / "release.json").write_text(json.dumps(release, indent=1, sort_keys=True) + "\n", encoding="utf-8")
    return release


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--site", type=Path, required=True)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--ref", default="main")
    args = parser.parse_args(argv)
    if not (args.site / "index.html").is_file():
        print(f"ERROR {args.site} is not a staged site (no index.html)")
        return 1
    release = stamp(args.site, args.commit, args.ref)
    print(f"release.json: {release['commit'][:12]} with {len(release['files'])} file hashes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
