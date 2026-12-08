"""Cache policy and production verifier, tested against a local Pages-like server.

The server mimics what Cloudflare Pages does with this repository: pretty URLs
(/atlas -> atlas.html, /tree/ -> tree/index.html) and the _headers file, with
rules applied in file order, splats, and "! Header" detaching earlier values.
"""

from __future__ import annotations

import fnmatch
import http.server
import json
import shutil
import sys
import tempfile
import threading
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import stage_public_site  # noqa: E402
import stamp_release  # noqa: E402
import verify_production as vp  # noqa: E402


def parse_rules(text: str) -> list[tuple[str, list[tuple[str, str | None]]]]:
    rules: list[tuple[str, list[tuple[str, str | None]]]] = []
    for raw in text.splitlines():
        if not raw.strip() or raw.lstrip().startswith("#"):
            continue
        if not raw[0].isspace():
            rules.append((raw.strip(), []))
        elif raw.strip().startswith("! "):
            rules[-1][1].append((raw.strip()[2:].strip().lower(), None))
        else:
            name, _, value = raw.strip().partition(":")
            rules[-1][1].append((name.strip().lower(), value.strip()))
    return rules


def headers_for(path: str, rules) -> dict[str, str]:
    out: dict[str, str] = {}
    for pattern, ops in rules:
        if not fnmatch.fnmatchcase(path, pattern):
            continue
        for name, value in ops:
            if value is None:
                out.pop(name, None)
            else:
                out[name] = f"{out[name]}, {value}" if name in out else value
    return out


class PagesLikeHandler(http.server.SimpleHTTPRequestHandler):
    rules: list = []
    extra: dict[str, str] = {"strict-transport-security": "max-age=15552000; includeSubDomains"}
    overrides: dict[str, bytes] = {}

    def log_message(self, *args):  # quiet
        pass

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        base = Path(self.directory)
        rel = path.lstrip("/")
        candidates = [rel + "index.html"] if (not rel or rel.endswith("/")) else [rel, rel + ".html", rel + "/index.html"]
        file = next((base / c for c in candidates if (base / c).is_file()), None)
        if file is None:
            self.send_error(404)
            return
        body = self.overrides.get(path, file.read_bytes()) if "?" not in self.path else file.read_bytes()
        self.send_response(200)
        for name, value in {**headers_for(path, self.rules), **self.extra}.items():
            self.send_header(name, value)
        self.send_header("Content-Type", self.guess_type(str(file)))
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


class CachePolicyTests(unittest.TestCase):
    def setUp(self):
        self.rules = parse_rules((ROOT / "_headers").read_text(encoding="utf-8"))

    def test_html_and_manifests_revalidate(self):
        for path in ("/", "/pages", "/tree/", "/works/aift-os", "/sitemap.xml", "/data/search-index.json",
                     "/assets/living-spectrum/tokens.json", "/home.css", "/fruit-atlas.js", "/release.json"):
            cc = headers_for(path, self.rules).get("cache-control")
            self.assertEqual(vp.cache_problems(path, cc), [], path)

    def test_images_cache_briefly_and_fingerprints_are_immutable(self):
        self.assertEqual(vp.cache_problems("/assets/aift-federation-hero.png", headers_for("/assets/aift-federation-hero.png", self.rules).get("cache-control")), [])
        cc = headers_for("/assets/immutable/app.3f9a2c1b.js", self.rules).get("cache-control")
        self.assertEqual(cc, "public, max-age=31536000, immutable")
        self.assertEqual(vp.cache_problems("/assets/immutable/app.3f9a2c1b.js", cc), [])

    def test_no_rule_joins_two_cache_control_values(self):
        for path in ("/", "/a.png", "/assets/immutable/x.1234abcd.png", "/release.json", "/x.svg"):
            cc = headers_for(path, self.rules)["cache-control"]
            self.assertNotIn("__duplicate__", vp.directives(cc), f"{path}: {cc}")

    def test_security_headers_on_every_rule_target(self):
        for path in ("/", "/a.png", "/assets/immutable/x.1234abcd.js"):
            h = headers_for(path, self.rules)
            self.assertEqual(h["x-frame-options"], "SAMEORIGIN")
            self.assertEqual(h["x-content-type-options"], "nosniff")

    def test_files_under_immutable_are_fingerprinted(self):
        folder = ROOT / "assets" / "immutable"
        for path in (folder.rglob("*") if folder.is_dir() else []):
            if path.is_file():
                self.assertRegex(path.name, r"[.-][0-9a-f]{8,}\.", f"{path} needs a content hash in its name")

    def test_no_unreviewed_service_worker(self):
        # A service worker can keep serving old pages whatever the HTTP headers say.
        tmp = Path(tempfile.mkdtemp())
        try:
            stage_public_site.stage(ROOT, tmp / "s")
            hits = [p.relative_to(tmp / "s").as_posix() for p in (tmp / "s").rglob("*")
                    if p.is_file() and p.suffix in (".html", ".js", ".mjs")
                    and "serviceWorker.register" in p.read_text(encoding="utf-8", errors="ignore")]
        finally:
            shutil.rmtree(tmp)
        self.assertEqual(hits, [], "service worker registration found; review docs/cache-policy.md first")

    def test_identity_entry_has_strict_non_caching_policy(self):
        for path in ("/login", "/login.html"):
            h = headers_for(path, self.rules)
            self.assertEqual(h["cache-control"], "no-store")
            self.assertEqual(h["referrer-policy"], "no-referrer")
            self.assertEqual(h["x-frame-options"], "DENY")
            for directive in ("default-src 'none'", "form-action 'none'", "frame-ancestors 'none'"):
                self.assertIn(directive, h["content-security-policy"])

    def test_detects_joined_cache_control(self):
        self.assertTrue(vp.cache_problems("/", "public, max-age=3600, public, max-age=0, must-revalidate"))


class VerifierTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp())
        cls.site = cls.tmp / "_site"
        stage_public_site.stage(ROOT, cls.site)
        stamp_release.stamp(cls.site, "c0ffee" * 6 + "abcd", "main", "2026-12-01T00:00:00+00:00")
        PagesLikeHandler.rules = parse_rules((cls.site / "_headers").read_text(encoding="utf-8"))
        handler = lambda *a, **k: PagesLikeHandler(*a, directory=str(cls.site), **k)  # noqa: E731
        cls.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.server.server_address[1]}"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        shutil.rmtree(cls.tmp)

    def run_verify(self, commit=None):
        evidence = self.tmp / "evidence.json"
        args = type("A", (), dict(site=self.site, expected_commit=commit, base=self.base, www=None,
                                  purge=False, browser=False, browser_base=None, evidence=evidence, wait=0))()
        return vp.verify(args)

    def test_release_and_every_canonical_url_match(self):
        PagesLikeHandler.overrides = {}
        ev = self.run_verify()
        self.assertTrue(ev["release"]["ok"], ev["release"])
        self.assertEqual(ev["counts"], {"match": ev["counts"]["match"]})
        self.assertGreater(ev["counts"]["match"], 200)
        only_redirect = [x for x in ev["discrepancies"] if not x.startswith("http redirect")]
        self.assertEqual(only_redirect, [])

    def test_stale_canonical_copy_is_detected(self):
        PagesLikeHandler.overrides = {"/": b"<!doctype html><title>old homepage</title>"}
        try:
            ev = self.run_verify()
        finally:
            PagesLikeHandler.overrides = {}
        stale = [r for r in ev["results"] if r["verdict"] == "stale"]
        self.assertEqual([r["path"] for r in stale], ["/"])
        self.assertEqual(ev["verdict"], "fail")

    def test_wrong_commit_fails(self):
        ev = self.run_verify(commit="0" * 40)
        self.assertFalse(ev["release"]["ok"])
        self.assertEqual(ev["verdict"], "fail")

    def test_evidence_is_json_serialisable(self):
        PagesLikeHandler.overrides = {}
        json.dumps(self.run_verify())


if __name__ == "__main__":
    unittest.main()
