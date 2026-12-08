"""Regression tests for the published-site link, asset and secret checks."""

import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import check_published_site as checker  # noqa: E402
import generate_sitemap  # noqa: E402

GOOD_HEADERS = """/*
  X-Content-Type-Options: nosniff
  X-Frame-Options: SAMEORIGIN
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=()
"""


class PublishedSiteCheckTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        (self.root / "assets").mkdir()
        (self.root / "assets/hero.png").write_bytes(b"\x89PNG")
        (self.root / "styles.css").write_text("body{background:url('assets/hero.png')}", encoding="utf-8")
        (self.root / "index.html").write_text(
            '<link rel="canonical" href="https://aifreedomtrust.com/">'
            '<link rel="stylesheet" href="styles.css">'
            '<img src="assets/hero.png" srcset="assets/hero.png 1x, assets/hero.png 2x">'
            '<a href="atlas">Atlas</a><a href="atlas.html#top">Atlas</a>'
            '<a href="https://example.org/">ext</a><a href="#top">top</a>'
            '<iframe src="atlas.html?embedded=1"></iframe>',
            encoding="utf-8",
        )
        (self.root / "atlas.html").write_text('<a href="./">home</a>', encoding="utf-8")
        (self.root / "_headers").write_text(GOOD_HEADERS, encoding="utf-8")
        generate_sitemap.main(["--root", str(self.root)])

    def run_main(self):
        return checker.main(self.root)

    def test_valid_site_passes(self):
        self.assertEqual(self.run_main(), 0)

    def test_missing_page_link_fails(self):
        (self.root / "atlas.html").write_text('<a href="missing.html">x</a>', encoding="utf-8")
        failures, _ = checker.check_links(self.root, ["atlas.html"])
        self.assertTrue(any("missing.html" in f for f in failures))

    def test_missing_image_and_css_asset_fail(self):
        (self.root / "assets/hero.png").unlink()
        failures, _ = checker.check_links(self.root, ["index.html"])
        self.assertTrue(any("img[src]" in f for f in failures))
        self.assertTrue(any("missing CSS asset" in f for f in failures))

    def test_reference_escaping_root_fails(self):
        (self.root / "atlas.html").write_text('<img src="../../etc/passwd">', encoding="utf-8")
        failures, _ = checker.check_links(self.root, ["atlas.html"])
        self.assertTrue(any("escapes the site root" in f for f in failures))

    def test_sensitive_file_names_fail(self):
        for name in (".env", ".env.production", "deploy.pem", "id_ed25519", ".dev.vars", "wrangler.toml"):
            with self.subTest(name=name):
                self.assertTrue(checker.check_publication(self.root, [name]))
        self.assertFalse(checker.check_publication(self.root, ["docs/security-and-privacy.md"]))

    def test_reviewed_internal_config_is_exact_and_repository_only(self):
        self.assertIn(checker.REVIEWED_INTERNAL_CONFIG, checker.REVIEWED_INTERNAL_CONFIGS)
        for name in checker.REVIEWED_INTERNAL_CONFIGS:
            with self.subTest(name=name):
                self._assert_reviewed_config_exact(name)

    def _assert_reviewed_config_exact(self, name):
        original = (ROOT / name).read_bytes()
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(original)
        self.assertTrue(checker.check_publication(self.root, [name]))
        self.assertFalse(checker.check_publication(
            self.root, [name], allow_reviewed_internal_config=True
        ))
        other = self.root / "wrangler.toml"
        other.write_bytes(original)
        self.assertTrue(checker.check_publication(
            self.root, ["wrangler.toml"], allow_reviewed_internal_config=True
        ))
        path.write_bytes(original + b"\n# changed\n")
        self.assertTrue(checker.check_publication(
            self.root, [name], allow_reviewed_internal_config=True
        ))
        path.write_bytes(original + b"\n" + b"ghp_" + b"A" * 36)
        errors = checker.check_publication(
            self.root, [name], allow_reviewed_internal_config=True
        )
        self.assertTrue(any("GitHub token" in error for error in errors))
        self.assertTrue(any("sensitive-looking" in error for error in errors))

    def test_every_reviewed_internal_config_is_exact(self):
        for name in checker.REVIEWED_INTERNAL_CONFIGS:
            with self.subTest(name=name):
                original = (ROOT / name).read_bytes()
                path = self.root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(original)
                self.assertFalse(checker.check_publication(self.root, [name], allow_reviewed_internal_config=True))
                self.assertTrue(checker.check_publication(self.root, [name]))
                path.write_bytes(original + b"\n# changed\n")
                self.assertTrue(checker.check_publication(self.root, [name], allow_reviewed_internal_config=True))

    def test_secret_content_fails(self):
        token = "ghp_" + "A" * 36
        (self.root / "notes.md").write_text(f"token {token}", encoding="utf-8")
        failures = checker.check_publication(self.root, ["notes.md"])
        self.assertTrue(any("GitHub token" in f for f in failures))
        (self.root / "notes.md").write_text("-----BEGIN OPENSSH " + "PRIVATE KEY-----", encoding="utf-8")
        self.assertTrue(checker.check_publication(self.root, ["notes.md"]))

    def test_headers_must_be_present_and_sameorigin(self):
        (self.root / "_headers").write_text(GOOD_HEADERS.replace("SAMEORIGIN", "DENY"), encoding="utf-8")
        self.assertTrue(any("x-frame-options" in f for f in checker.check_headers(self.root)))
        (self.root / "_headers").write_text(
            GOOD_HEADERS + "  Strict-Transport-Security: max-age=1\n", encoding="utf-8"
        )
        self.assertTrue(any("HSTS" in f for f in checker.check_headers(self.root)))
        (self.root / "_headers").unlink()
        self.assertEqual(checker.check_headers(self.root), ["_headers is missing"])

    def test_stale_sitemap_fails(self):
        (self.root / "new.html").write_text("<p>new</p>", encoding="utf-8")
        self.assertTrue(checker.check_sitemap(self.root))
        self.assertEqual(self.run_main(), 1)

    def test_repository_passes(self):
        self.assertEqual(checker.main(ROOT), 0)


if __name__ == "__main__":
    unittest.main()
