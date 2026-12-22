#!/usr/bin/env python3
"""Copy the public website into a staging directory for Cloudflare Pages.

Only an explicit allowlist is published (see docs/published-files.md):

* root web files: *.html, *.css, *.js, *.mjs, robots.txt, sitemap.xml, _headers
  (excluding *.test.* and *-acceptance.mjs harnesses);
* the public directories assets/, data/, docs/, tree/, library/, connections/, living-atlas/, works/ and explore/
  (generated Tree of Emergence, Library, Tree connection and Living Atlas pages, see
  scripts/build-*-pages.mjs).

* exact reviewed CircleUnchain explorer files: explorer/index.html and
  explorer/data/genesis.json and explorer/data/corrections.json (no recursive explorer directory publication).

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
PUBLIC_EXACT_FILES = ("explorer/index.html", "explorer/data/genesis.json", "explorer/data/corrections.json")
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
    root = root.resolve()
    out = out.resolve()
    protected = set(PUBLIC_DIRS) | {Path(name).parts[0] for name in PUBLIC_EXACT_FILES}
    if out == root or out in root.parents or (root in out.parents and out.relative_to(root).parts[0] in protected):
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
    for name in PUBLIC_EXACT_FILES:
        path = root / name
        if not path.exists() and not path.is_symlink():
            continue
        if not path.is_file() or any(p.is_symlink() for p in (path, *path.parents) if p != root and root in p.parents):
            raise ValueError(f"refusing non-regular or linked public file: {name}")
        target = out / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(path, target)
        copied.append(name)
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
