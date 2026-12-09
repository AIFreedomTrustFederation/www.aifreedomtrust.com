"""Regression tests for automated sitemap generation."""

import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import generate_sitemap  # noqa: E402
from public_pages import page_url, public_pages  # noqa: E402


class SitemapGenerationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        for name in ("index.html", "zeta.html", "atlas.html"):
            (self.root / name).write_text("<!doctype html><title>x</title>", encoding="utf-8")
        (self.root / "docs").mkdir()
        (self.root / "docs/organization-map.html").write_text("<p>map</p>", encoding="utf-8")
        (self.root / "docs/private-notes.html").write_text("<p>no</p>", encoding="utf-8")
        (self.root / "styles.css").write_text("body{}", encoding="utf-8")

    def test_index_first_then_sorted_root_pages_then_extras(self):
        self.assertEqual(
            public_pages(self.root),
            ["index.html", "atlas.html", "zeta.html", "docs/organization-map.html"],
        )

    def test_urls_are_canonical_apex_and_extensionless(self):
        self.assertEqual(page_url("index.html"), "https://aifreedomtrust.com/")
        self.assertEqual(page_url("atlas.html"), "https://aifreedomtrust.com/atlas")
        self.assertEqual(
            page_url("docs/organization-map.html"),
            "https://aifreedomtrust.com/docs/organization-map",
        )

    def test_render_lists_every_public_page_once(self):
        xml = generate_sitemap.render_sitemap(self.root)
        self.assertTrue(xml.startswith('<?xml version="1.0" encoding="UTF-8"?>'))
        self.assertEqual(xml.count("<url>"), 4)
        self.assertNotIn("private-notes", xml)
        self.assertNotIn("www.aifreedomtrust.com", xml)

    def test_check_mode_detects_stale_and_accepts_current(self):
        args = ["--root", str(self.root)]
        self.assertEqual(generate_sitemap.main(["--check", *args]), 1)
        self.assertEqual(generate_sitemap.main(args), 0)
        self.assertEqual(generate_sitemap.main(["--check", *args]), 0)
        (self.root / "new-page.html").write_text("<p>new</p>", encoding="utf-8")
        self.assertEqual(generate_sitemap.main(["--check", *args]), 1)

    def test_legal_routes_are_discovered_in_canonical_order(self):
        routes = ("privacy", "terms", "support", "accessibility")
        for route in routes:
            (self.root / route).mkdir()
            (self.root / route / "index.html").write_text("<p>legal</p>", encoding="utf-8")
        self.assertEqual(public_pages(self.root)[-4:], [f"{route}/index.html" for route in routes])
        xml = generate_sitemap.render_sitemap(self.root)
        for route in routes:
            self.assertIn(f"<loc>https://aifreedomtrust.com/{route}/</loc>", xml)

    def test_repository_sitemap_is_current(self):
        expected = generate_sitemap.render_sitemap(ROOT)
        self.assertEqual((ROOT / "sitemap.xml").read_text(encoding="utf-8"), expected)
        self.assertGreaterEqual(expected.count("<url>"), 18)


if __name__ == "__main__":
    unittest.main()
