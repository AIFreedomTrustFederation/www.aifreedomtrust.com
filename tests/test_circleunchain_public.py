"""Public-only CircleUnchain route regression; never needs private credentials."""
import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/"scripts"))
import stage_public_site
import verify_production

class CircleUnchainPublicTests(unittest.TestCase):
    def test_projection_and_corrected_page(self):
        base=ROOT/"explorer"
        seed=json.loads((base/"data/genesis.json").read_text())
        updates=json.loads((base/"data/corrections.json").read_text())
        self.assertIs(seed["production_commissioned"],False)
        self.assertIs(seed["issuance_enabled"],False)
        self.assertEqual(seed["issued_value_units"],0)
        self.assertEqual(len(seed["evidence"]),10)
        self.assertEqual(sum(e["provided_sidecar"]=="matched" for e in seed["evidence"]),8)
        self.assertEqual(updates["genesis_head_sha384"],seed["integrity"]["private_chain_head_sha384"])
        latest=updates["corrections"][-1]
        self.assertIs(latest["issuance_eligible"],False)
        self.assertEqual(latest["artifact_sha384"],hashlib.sha384((base/"index.html").read_bytes()).hexdigest())
        html=(base/"index.html").read_text()
        self.assertIn("complete original directive has not been recovered",html)
        self.assertIn('href="data/genesis.json"',html)
        self.assertIn('href="data/corrections.json"',html)
        self.assertNotIn("full directive is reproduced",html)
        self.assertIn("explorer/data/genesis.json",verify_production.KEY_ASSETS)
        self.assertIn("explorer/data/corrections.json",verify_production.KEY_ASSETS)
        self.assertIn("/explorer/",verify_production.BROWSER_PATHS)

    def test_only_reviewed_explorer_files_are_staged(self):
        with tempfile.TemporaryDirectory() as t:
            root=Path(t)/"repo";root.mkdir()
            for name in stage_public_site.PUBLIC_EXACT_FILES:
                dest=root/name;dest.parent.mkdir(parents=True,exist_ok=True)
                dest.write_bytes((ROOT/name).read_bytes())
            (root/"explorer/data/private.txt").write_text("not published")
            out=Path(t)/"stage"
            stage_public_site.stage(root,out)
            actual={str(p.relative_to(out)) for p in out.rglob("*") if p.is_file()}
            self.assertEqual(actual,set(stage_public_site.PUBLIC_EXACT_FILES))
