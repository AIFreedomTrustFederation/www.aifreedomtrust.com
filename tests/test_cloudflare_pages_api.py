"""Tests for the Cloudflare Pages deployment resolver used by the promotion pipeline."""

from __future__ import annotations

import importlib.util
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts" / "cloudflare_pages_api.py"
SPEC = importlib.util.spec_from_file_location("aift_pages_api", SCRIPT)
assert SPEC and SPEC.loader
pages_api = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(pages_api)

COMMIT = "a" * 40
PREVIOUS = "b" * 40


def deployment(commit: str | None, environment: str = "production") -> dict:
    return {
        "id": f"deployment-{commit[:4] if commit else 'latest'}",
        "url": f"https://{commit[:4] if commit else 'latest'}.example",
        "environment": environment,
        "deployment_trigger": {"metadata": {"commit_hash": commit}},
    }


class PagesApiTests(unittest.TestCase):
    def test_latest_requires_matching_commit(self) -> None:
        deployments = [deployment(COMMIT), deployment(PREVIOUS)]
        with patch.object(pages_api, "_request", return_value=deployments) as request:
            found = pages_api.latest_deployment("project", "production", COMMIT)
        self.assertEqual(found["id"], "deployment-aaaa")
        request.assert_called_once()
        path = request.call_args.args[1]
        self.assertIn("env=production", path)
        self.assertIn("per_page=20", path)

    def test_latest_latest_when_commit_is_absent(self) -> None:
        with patch.object(pages_api, "_request", return_value=[deployment(None)]):
            found = pages_api.latest_deployment("project", "preview", None)
        self.assertEqual(found["id"], "deployment-latest")

    def test_latest_raises_when_commit_is_missing(self) -> None:
        with patch.object(pages_api, "_request", return_value=[deployment(PREVIOUS)]):
            with self.assertRaises(pages_api.CloudflareError):
                pages_api.latest_deployment("project", "production", COMMIT, attempts=1, delay=0)

    def test_rollback_uses_project_and_deployment_id(self) -> None:
        with patch.object(pages_api, "_request", return_value={"id": "rollback"}) as request:
            result = pages_api.rollback("project", "deployment-id")
        self.assertEqual(result["id"], "rollback")
        path = request.call_args.args[1]
        self.assertEqual(path, "/pages/projects/project/deployments/deployment-id/rollback")
        self.assertEqual(request.call_args.args[0], "POST")


if __name__ == "__main__":
    unittest.main()
