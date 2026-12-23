"""Regression checks for public editorial metadata and early keyboard bypasses."""
from html.parser import HTMLParser
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from public_pages import public_pages, page_url

class PageMarkup(HTMLParser):
    def __init__(self):
        super().__init__()
        self.canonicals = []
        self.ids = set()
        self.skip = []
        self.title = ""
        self.in_title = False
        self.links = []
    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "link" and a.get("rel") == "canonical":
            self.canonicals.append(a.get("href"))
        if a.get("id"):
            self.ids.add(a["id"])
        if tag == "a":
            self.links.append(a.get("href"))
            if "aift-skip-link" in a.get("class", "").split():
                self.skip.append(a.get("href"))
        if tag == "title":
            self.in_title = True
    def handle_endtag(self, tag):
        if tag == "title":
            self.in_title = False
    def handle_data(self, data):
        if self.in_title:
            self.title += data

def parse(page):
    doc = PageMarkup()
    doc.feed((ROOT / page).read_text(encoding="utf-8"))
    return doc

class PublicReadingQuality(unittest.TestCase):
    def test_canonicals_and_unique_titles(self):
        seen = {}
        for page in public_pages():
            with self.subTest(page=page):
                doc = parse(page)
                # An archived byte-for-byte release is governed by its preservation gate.
                if page != "living-universe-full.html":
                    self.assertEqual(doc.canonicals, [page_url(page)])
                self.assertTrue(doc.title.strip())
                self.assertNotIn(doc.title, seen, seen.get(doc.title))
                seen[doc.title] = page

    def test_legacy_pages_have_keyboard_bypass(self):
        for page in ("evidence-quest-atlas.html", "living-mathematics.html",
                     "release-readiness.html", "docs/organization-map.html"):
            with self.subTest(page=page):
                doc = parse(page)
                self.assertEqual(doc.skip, ["#main"])
                self.assertIn("main", doc.ids)

    def test_explorer_is_discoverable_and_spectrum_links_current(self):
        self.assertIn("explorer/index.html", parse("pages.html").links)
        self.assertIn("biozoe/index.html", public_pages())
        self.assertIn("index.html#six-dimensions", parse("cinematic-world.html").links)
        self.assertIn("six-dimensions", parse("index.html").ids)
        self.assertNotIn("index.html#spectral-pathways", parse("cinematic-world.html").links)
        self.assertIn("vision/index.html#the-living-manifold-differentiation-and-integration",
                      parse("cinematic-world.html").links)
