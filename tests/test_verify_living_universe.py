"""The production verifier's /living-universe data check, with negative controls.

The pure comparison always runs. The browser controls need Python Playwright and
Chromium; they serve this repository locally, answer the Genesis Atlas request
with a fixture (no network), and then withhold the projection or the Atlas in
turn to prove the gate fails while the page keeps its honest fallback text.
"""

from __future__ import annotations

import functools
import http.server
import json
import sys
import threading
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import verify_production as vp  # noqa: E402

ATLAS_FIXTURE = {
    "kind": "living-atlas-manifest", "status": "canonical-draft",
    "entities": [
        {"id": "a", "type": "repository", "label": "A", "description": "fixture", "visibility": "public", "evidenceStatus": "documented"},
        {"id": "b", "type": "publication", "label": "B", "description": "fixture", "visibility": "public", "evidenceStatus": "documented"},
        {"id": "c", "type": "service", "label": "C", "description": "fixture", "visibility": "private", "evidenceStatus": "documented"},
    ],
    "treeMappings": [{"atlasEntityId": "a", "treeNodeId": "root", "relation": "is", "status": "draft", "description": "fixture"}],
}


def projection_stats() -> list[int]:
    nodes = json.loads((ROOT / vp.PROJECTION).read_text(encoding="utf-8"))["nodes"]
    return [sum(1 for n in nodes if n["kind"] == k) for k in vp.NODE_KINDS]


def expected(cards: int | None = 2, atlas_error: str | None = None) -> dict:
    return {"stats": projection_stats(), "atlas_url": vp.ATLAS_URL, "genesis_cards": cards, "atlas_error": atlas_error}


class ComparisonTests(unittest.TestCase):
    def good(self) -> dict:
        return {"settled": True, "stats": projection_stats(), "status": "", "genesis_cards": 2, "genesis_status": "2 public"}

    def test_matching_page_passes(self):
        self.assertEqual(vp.living_universe_problems(self.good(), expected(), []), [])

    def test_empty_summary_fails(self):
        observed = {**self.good(), "stats": [], "status": "Unable to load world model: HTTP 404"}
        self.assertTrue(any("source-map summary" in p for p in vp.living_universe_problems(observed, expected(), [])))

    def test_missing_genesis_cards_fail(self):
        observed = {**self.good(), "genesis_cards": 0, "genesis_status": "Genesis mapping unavailable: Failed to fetch."}
        self.assertTrue(any("Genesis correspondence" in p for p in vp.living_universe_problems(observed, expected(), [])))

    def test_unreadable_atlas_fails_instead_of_passing(self):
        problems = vp.living_universe_problems(self.good(), expected(None, "HTTP 0 timed out"), [])
        self.assertTrue(any("Atlas unreadable" in p for p in problems))

    def test_unsettled_page_fails(self):
        self.assertTrue(vp.living_universe_problems({**self.good(), "settled": False}, expected(), []))

    def test_failed_source_request_fails_but_other_failures_are_only_recorded(self):
        self.assertEqual(vp.living_universe_problems(self.good(), expected(), ["https://x.test/favicon.ico (HTTP 404)"]), [])
        failed = [f"https://site.test/{vp.PROJECTION} (HTTP 503)"]
        self.assertTrue(vp.living_universe_problems(self.good(), expected(), failed))

    def test_expectations_come_from_the_staged_projection(self):
        self.assertIn(vp.PROJECTION, vp.KEY_ASSETS)
        self.assertIn("genesis-bridge.js", vp.KEY_ASSETS)
        self.assertEqual(sum(projection_stats()) > 0, True)


def _browser():
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        return None, None
    try:
        p = sync_playwright().start()
        return p, p.chromium.launch()
    except Exception:  # noqa: BLE001 - no usable Chromium here
        return None, None


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


class BrowserNegativeControls(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pw, cls.browser = _browser()
        if not cls.browser:
            raise unittest.SkipTest("Playwright Chromium unavailable")
        cls.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(ROOT)))
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.server.server_address[1]}"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.browser.close()
        cls.pw.stop()

    def run_page(self, *, withhold_projection=False, withhold_atlas=False, profile="desktop"):
        options = {"viewport": {"width": 1280, "height": 800}} if profile == "desktop" else self.pw.devices["Pixel 7"]
        context = self.browser.new_context(**options)

        def route(r):
            url = r.request.url
            if url == vp.ATLAS_URL:
                return r.abort() if withhold_atlas else r.fulfill(
                    status=200, content_type="application/json", body=json.dumps(ATLAS_FIXTURE),
                    headers={"Access-Control-Allow-Origin": "*"})
            if not url.startswith(self.base):
                return r.abort()  # hermetic: nothing leaves the machine
            if withhold_projection and url.split("?")[0].endswith("/" + vp.PROJECTION):
                return r.fulfill(status=503, body="withheld")
            return r.continue_()

        context.route("**/*", route)
        page = context.new_page()
        failed: list[str] = []
        vp._watch_requests(page, failed)
        page.goto(self.base + "/living-universe.html", wait_until="load", timeout=45000)
        observed = vp.observe_living_universe(page, timeout_ms=15000)
        context.close()
        return observed, vp.living_universe_problems(observed, expected(2), failed)

    def test_positive_control_passes_on_both_profiles(self):
        for profile in ("desktop", "android"):
            with self.subTest(profile=profile):
                observed, problems = self.run_page(profile=profile)
                self.assertEqual(problems, [], observed)

    def test_withheld_projection_fails_with_fallback_text(self):
        observed, problems = self.run_page(withhold_projection=True)
        self.assertTrue(any("source-map summary" in p for p in problems), problems)
        self.assertTrue(any(vp.PROJECTION in p for p in problems), problems)
        self.assertTrue(observed["status"].startswith("Unable to load world model"), observed)
        self.assertEqual(observed["genesis_cards"], 2)  # the Atlas panel is independent

    def test_withheld_atlas_fails_with_fallback_text(self):
        observed, problems = self.run_page(withhold_atlas=True)
        self.assertTrue(any("Genesis correspondence" in p for p in problems), problems)
        self.assertIn("Genesis mapping unavailable", observed["genesis_status"])
        self.assertEqual(observed["stats"], projection_stats())  # the source map stays available


if __name__ == "__main__":
    unittest.main()
