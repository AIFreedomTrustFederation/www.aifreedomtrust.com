import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from stamp_release import stamp
from verify_release_artifact import verify

class ReleaseArtifactTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.site = Path(self.temp.name)
        (self.site / "index.html").write_text("home")
        self.metadata = self.site / "data/our-works/.github/source.json"
        self.metadata.parent.mkdir(parents=True)
        self.metadata.write_text("{}")
        stamp(self.site, "abc", "preview")

    def test_complete(self):
        self.assertEqual(verify(self.site, "abc"), 2)

    def test_missing_hidden_metadata(self):
        self.metadata.unlink()
        with self.assertRaisesRegex(ValueError, "missing=.*source.json"):
            verify(self.site, "abc")

    def test_changed(self):
        self.metadata.write_text("changed")
        with self.assertRaisesRegex(ValueError, "changed=.*source.json"):
            verify(self.site, "abc")

    def test_extra(self):
        (self.site / "extra.txt").write_text("extra")
        with self.assertRaisesRegex(ValueError, "extra=.*extra.txt"):
            verify(self.site, "abc")

    def test_wrong_commit(self):
        with self.assertRaisesRegex(ValueError, "commit mismatch"):
            verify(self.site, "different")
