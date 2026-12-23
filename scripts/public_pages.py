#!/usr/bin/env python3
"""Single source of truth for the public HTML pages the portal publishes."""

from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CANONICAL_ORIGIN = "https://aifreedomtrust.com"
# Public pages outside the repository root.
EXTRA_PUBLIC_PAGES = ("docs/organization-map.html", "explorer/index.html")
# Directories whose *.html files are all public pages (generated Tree pages).
PUBLIC_PAGE_DIRS = ("tree", "library", "connections", "living-atlas", "works", "explore", "vision", "biozoe", "booksmith", "infinitarian-press", "privacy", "terms", "support", "accessibility")
# Root HTML files that are build artifacts or fixtures rather than public pages.
EXCLUDED_PAGES: frozenset[str] = frozenset()


def public_pages(root: Path = ROOT) -> list[str]:
    """Return repository-relative public page paths, index.html first."""
    pages = sorted(
        path.name
        for path in root.glob("*.html")
        if path.is_file() and path.name not in EXCLUDED_PAGES
    )
    pages += [page for page in EXTRA_PUBLIC_PAGES if (root / page).is_file()]
    for directory in PUBLIC_PAGE_DIRS:
        folder = root / directory
        if folder.is_dir():
            index = folder / "index.html"
            if index.is_file():
                pages.append(f"{directory}/index.html")
            pages += sorted(
                f"{directory}/{path.name}"
                for path in folder.glob("*.html")
                if path.is_file() and path.name != "index.html"
            )
    if "index.html" in pages:
        pages.remove("index.html")
        pages.insert(0, "index.html")
    return pages


def page_url(page: str, origin: str = CANONICAL_ORIGIN) -> str:
    """Canonical URL for a page.

    Cloudflare Pages serves ``atlas.html`` at ``/atlas`` (``/atlas.html``
    308-redirects there), and GitHub Pages also resolves extensionless paths,
    so the sitemap lists extensionless URLs that work on both hosts without a
    redirect hop.
    """
    if page == "index.html":
        return f"{origin}/"
    if page.endswith("/index.html"):
        return f"{origin}/{page[: -len('index.html')]}"
    if page.endswith(".html"):
        page = page[: -len(".html")]
    return f"{origin}/{page}"
