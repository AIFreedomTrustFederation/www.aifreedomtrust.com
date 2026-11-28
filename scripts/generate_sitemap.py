#!/usr/bin/env python3
"""Generate sitemap.xml from the public HTML pages.

Usage:
  python scripts/generate_sitemap.py          # rewrite sitemap.xml
  python scripts/generate_sitemap.py --check  # fail if sitemap.xml is stale
"""

import argparse
import sys
from pathlib import Path
from xml.sax.saxutils import escape

sys.path.insert(0, str(Path(__file__).resolve().parent))
from public_pages import CANONICAL_ORIGIN, ROOT, page_url, public_pages  # noqa: E402


def render_sitemap(root: Path = ROOT, origin: str = CANONICAL_ORIGIN) -> str:
    lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ]
    for page in public_pages(root):
        lines.append(f"  <url><loc>{escape(page_url(page, origin))}</loc></url>")
    lines.append("</urlset>")
    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="verify sitemap.xml is current")
    parser.add_argument("--root", type=Path, default=ROOT)
    args = parser.parse_args(argv)

    expected = render_sitemap(args.root)
    target = args.root / "sitemap.xml"
    if args.check:
        current = target.read_text(encoding="utf-8") if target.is_file() else ""
        if current != expected:
            print("ERROR sitemap.xml is stale; run: python scripts/generate_sitemap.py")
            return 1
        print(f"sitemap.xml is current ({expected.count('<url>')} pages).")
        return 0
    target.write_text(expected, encoding="utf-8")
    print(f"Wrote sitemap.xml with {expected.count('<url>')} pages.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
