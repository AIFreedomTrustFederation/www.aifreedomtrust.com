"""Tests for the production rollback snapshot/rollback guard."""

from __future__ import annotations

import importlib.util
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts" / "production_rollback.py"
SPEC = importlib.util.spec_from_file_location("aift_rollback", SCRIPT)
assert SPEC and SPEC.loader
rollback_module = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(rollback_module)


def write_snapshot(root: Path, **overrides) -> None:
    snapshot = {
        "previous": {"id": "previous", "url": "https://aifreedomtrust.com/"},
        "current": {"id": "current", "url": "https://aifreedomtrust.com/"},
        "deployed": True,
        "commit": "a" * 40,
        "project": "aifreedomtrust",
        "captured_at": "2026-12-07T00:00:00Z",
    }
    snapshot.update(overrides)
    (root / "production-ids.json").write_text(json.dumps(snapshot), encoding="utf-8")


class ProductionRollbackTests(unittest.TestCase):
    def setUp(self) -> None:
        self._temp = tempfile.TemporaryDirectory()
        self.addCleanup(self._temp.cleanup)
        self.old_cwd = os.getcwd()
        os.chdir(self._temp.name)
        self.addCleanup(os.chdir, self.old_cwd)
        os.environ["PAGES_PROJECT"] = "aifreedomtrust"
        os.environ["CLOUDFLARE_PAGES_API_TOKEN"] = "pages-token"

    def test_no_snapshot_is_safe(self) -> None:
        with patch.object(rollback_module, "rollback") as rollback:
            self.assertEqual(rollback_module.main(), 0)
        rollback.assert_not_called()

    def test_not_deployed_is_safe(self) -> None:
        write_snapshot(Path("."), deployed=False)
        with patch.object(rollback_module, "rollback") as rollback:
            self.assertEqual(rollback_module.main(), 0)
        rollback.assert_not_called()

    def test_rolls_back_to_previous(self) -> None:
        write_snapshot(Path("."))
        with patch.object(rollback_module, "rollback", return_value={"id": "rolled-back"}) as rollback:
            self.assertEqual(rollback_module.main(), 0)
        rollback.assert_called_once_with("aifreedomtrust", "previous", token="pages-token")

    def test_already_previous_is_safe(self) -> None:
        write_snapshot(Path("."), current={"id": "previous", "url": "https://aifreedomtrust.com/"})
        with patch.object(rollback_module, "rollback") as rollback:
            self.assertEqual(rollback_module.main(), 0)
        rollback.assert_not_called()

    def test_missing_previous_is_a_failure(self) -> None:
        write_snapshot(Path("."), previous={"id": "", "url": ""})
        with patch.object(rollback_module, "rollback") as rollback:
            self.assertEqual(rollback_module.main(), 1)
        rollback.assert_not_called()


if __name__ == "__main__":
    unittest.main()
