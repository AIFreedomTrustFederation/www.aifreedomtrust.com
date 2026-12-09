#!/usr/bin/env python3
"""Copy the public website into a staging directory for Cloudflare Pages.

Only an explicit allowlist is published (see docs/published-files.md):

* root web files: *.html, *.css, *.js, *.mjs, robots.txt, sitemap.xml, _headers
  (excluding *.test.* and *-acceptance.mjs harnesses);
* the public directories assets/, data/, docs/, tree/, library/, connections/, living-atlas/, works/ and explore/
  (generated Tree of Emergence, Library, Tree connection and Living Atlas pages, see
  scripts/build-*-pages.mjs).

Everything else -- .git, .github, .aift, scripts/, tests/, source/, release/,
validation/, root Markdown and repository metadata -- stays out of the upload.

Usage: python scripts/stage_public_site.py [--out _site]
"""

import argparse
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ROOT_SUFFIXES = {".html", ".css", ".js", ".mjs"}
ROOT_FILES = {"robots.txt", "sitemap.xml", "_headers"}
PUBLIC_DIRS = ("assets", "data", "docs", "tree", "library", "connections", "living-atlas", "works", "explore", "vision", "gateway", "os", "booksmith", "infinitarian-press", "biozoe", "privacy", "terms", "support", "accessibility")
EXCLUDED_ROOT_MARKERS = (".test.", "-acceptance.")


def is_public_root_file(path: Path) -> bool:
    if not path.is_file():
        return False
    if path.name in ROOT_FILES:
        return True
    if path.suffix not in ROOT_SUFFIXES:
        return False
    return not any(marker in path.name for marker in EXCLUDED_ROOT_MARKERS)


def stage(root: Path, out: Path) -> list[str]:
    out = out.resolve()
    if out == root.resolve() or root.resolve() in out.parents and out.name in PUBLIC_DIRS:
        raise ValueError(f"refusing unsafe staging directory: {out}")
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    copied: list[str] = []
    for path in sorted(root.iterdir()):
        if is_public_root_file(path):
            shutil.copy2(path, out / path.name)
            copied.append(path.name)
    for directory in PUBLIC_DIRS:
        source = root / directory
        if not source.is_dir():
            continue
        for path in sorted(source.rglob("*")):
            if path.is_file() and "__pycache__" not in path.parts:
                target = out / path.relative_to(root)
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(path, target)
                copied.append(str(path.relative_to(root)))
    return copied


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=ROOT / "_site")
    parser.add_argument("--root", type=Path, default=ROOT)
    args = parser.parse_args(argv)
    try:
        copied = stage(args.root, args.out)
    except ValueError as error:
        print(f"ERROR {error}")
        return 1
    print(f"Staged {len(copied)} public files into {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
