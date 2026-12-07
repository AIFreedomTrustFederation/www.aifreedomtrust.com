"""Regression tests for the Cloudflare Pages public-file staging allowlist."""

import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import stage_public_site  # noqa: E402


class StagePublicSiteTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name) / "repo"
        self.root.mkdir()
        files = {
            "index.html": "x", "styles.css": "x", "app.js": "x", "world.mjs": "x",
            "world.test.mjs": "x", "living-browser-acceptance.mjs": "x",
            "robots.txt": "x", "sitemap.xml": "x", "_headers": "x",
            "README.md": "x", "AGENTS.md": "x", "aift.repo.json": "{}", ".gitignore": "x",
            "assets/hero.png": "x", "data/world.json": "{}", "docs/status.md": "x",
            "docs/organization-map.html": "x", "scripts/tool.py": "x", "tests/t.py": "x",
            "source/build.py": "x", "release/r.json": "{}", "validation/v.json": "{}",
            ".github/workflows/w.yml": "x", ".aift/a.json": "{}", ".git/config": "x",
            ".github/federation-verifier-candidate/wrangler.toml": "internal config",
        }
        for name, text in files.items():
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding="utf-8")
        self.out = Path(self.temp.name) / "_site"

    def staged(self):
        stage_public_site.stage(self.root, self.out)
        return {str(p.relative_to(self.out)) for p in self.out.rglob("*") if p.is_file()}

    def test_allowlist_is_exact(self):
        self.assertEqual(
            self.staged(),
            {
                "index.html", "styles.css", "app.js", "world.mjs", "robots.txt",
                "sitemap.xml", "_headers", "assets/hero.png", "data/world.json",
                "docs/status.md", "docs/organization-map.html",
            },
        )

    def test_restaging_removes_stale_files(self):
        self.staged()
        (self.root / "app.js").unlink()
        self.assertNotIn("app.js", self.staged())

    def test_refuses_to_stage_over_repository_root(self):
        with self.assertRaises(ValueError):
            stage_public_site.stage(self.root, self.root)

    def test_repository_stage_passes_published_site_check(self):
        import check_published_site

        out = Path(self.temp.name) / "repo-site"
        stage_public_site.stage(ROOT, out)
        for forbidden in (".github", "scripts", "tests", "source", "README.md", ".git"):
            self.assertFalse((out / forbidden).exists(), forbidden)
        self.assertEqual(check_published_site.main(out), 0)


if __name__ == "__main__":
    unittest.main()
