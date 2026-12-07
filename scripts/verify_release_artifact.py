#!/usr/bin/env python3
"""Fail closed if a transported public site differs from its release manifest."""
import argparse
import json
from pathlib import Path
from stamp_release import SCHEMA, file_hashes

def verify(site: Path, commit: str) -> int:
    release = json.loads((site / "release.json").read_text(encoding="utf-8"))
    if release.get("schema") != SCHEMA or release.get("commit") != commit:
        raise ValueError("release schema or commit mismatch")
    expected = release["files"]
    if not isinstance(expected, dict) or "index.html" not in expected:
        raise ValueError("invalid release file manifest")
    actual = file_hashes(site)
    missing = sorted(expected.keys() - actual.keys())
    extra = sorted(actual.keys() - expected.keys())
    changed = sorted(k for k in expected.keys() & actual.keys() if expected[k] != actual[k])
    if missing or extra or changed:
        raise ValueError(f"artifact mismatch: missing={missing}, extra={extra}, changed={changed}")
    return len(actual)

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--site", type=Path, required=True)
    parser.add_argument("--expected-commit", required=True)
    args = parser.parse_args()
    try:
        count = verify(args.site, args.expected_commit)
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.exit(1, f"ERROR {error}\n")
    print(f"Transported release verified: {count} file hashes match {args.expected_commit}")
