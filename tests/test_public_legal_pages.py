"""Regression checks for public legal routes (not a full accessibility audit)."""
import tempfile
import unittest
from html.parser import HTMLParser
from pathlib import Path
from xml.etree import ElementTree
from scripts.stage_public_site import stage

ROOT = Path(__file__).resolve().parents[1]
ROUTES = ("privacy", "terms", "support", "accessibility")

class Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tags = []
    def handle_starttag(self, tag, attrs):
        self.tags.append((tag, dict(attrs)))

class PublicLegalPages(unittest.TestCase):
    def test_homepage_footer_contains_legal_links(self):
        parser = Page()
        homepage = (ROOT / "index.html").read_text(encoding="utf-8")
        footer = homepage.split('<footer class="site">', 1)[1].split("</footer>", 1)[0]
        parser.feed(footer)
        self.assertTrue(any(t == "div" and a.get("aria-label") == "Legal and support" for t, a in parser.tags))
        for route in ROUTES:
            self.assertTrue(any(t == "a" and a.get("href") == f"{route}/" for t, a in parser.tags))

    def test_staging_and_navigation(self):
        with tempfile.TemporaryDirectory() as temp:
            out = Path(temp) / "site"
            paths = stage(ROOT, out)
            self.assertIn("assets/federation-legal.css", paths)
            for route in ROUTES:
                with self.subTest(route=route):
                    self.assertIn(f"{route}/index.html", paths)
                    parser = Page()
                    parser.feed((out / route / "index.html").read_text())
                    tags = parser.tags
                    self.assertIn(("html", {"lang": "en"}), tags)
                    self.assertEqual(sum(t == "h1" for t, _ in tags), 1)
                    self.assertTrue(any(t == "main" and a.get("id") == "main" for t, a in tags))
                    self.assertTrue(any(t == "a" and a.get("href") == "#main" for t, a in tags))
                    self.assertFalse(any(t in ("script", "iframe", "form") for t, _ in tags))
                    self.assertTrue(any(t == "link" and a.get("rel") == "canonical" and a.get("href") == f"https://aifreedomtrust.com/{route}/" for t, a in tags))
                    self.assertTrue(any(t == "aside" and a.get("aria-label") == "In plain language" for t, a in tags))
                    self.assertTrue(any(t == "details" and a.get("class") == "contents" for t, a in tags))
                    ids = [a.get("id") for t, a in tags if t == "h2"]
                    self.assertTrue(all(ids))
                    self.assertEqual(len(ids), len(set(ids)))
                    for section_id in ids:
                        self.assertTrue(any(t == "a" and a.get("href") == f"#{section_id}" for t, a in tags))
                    for target in ROUTES:
                        self.assertTrue(any(t == "a" and a.get("href") == f"../{target}/" for t, a in tags))
            locations = {x.text for x in ElementTree.parse(out / "sitemap.xml").iter("{http://www.sitemaps.org/schemas/sitemap/0.9}loc")}
            for route in ROUTES:
                self.assertIn(f"https://aifreedomtrust.com/{route}/", locations)

if __name__ == "__main__":
    unittest.main()
