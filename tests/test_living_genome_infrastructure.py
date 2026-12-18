"""Regression tests for the Living Genome infrastructure dependency manifest."""

from __future__ import annotations

import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MANIFEST_PATH = ROOT / "data" / "living-genome-infrastructure.json"


class LivingGenomeInfrastructureTests(unittest.TestCase):
    def setUp(self) -> None:
        self.manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))

    def test_schema_and_portability_invariants(self) -> None:
        self.assertEqual(self.manifest["schema"], "aift.living-genome.infrastructure.v1")
        self.assertEqual(self.manifest["repository"], "AIFreedomTrustFederation/www.aifreedomtrust.com")

        direction = self.manifest["architecture_direction"]
        self.assertIs(direction["paid_services_permitted"], False)
        self.assertIs(direction["duplicate_infrastructure_permitted"], False)

        adapter = self.manifest["deployment_adapter"]
        self.assertEqual(adapter["provider"], "cloudflare")
        self.assertEqual(adapter["project_name"], "aifreedomtrust")
        self.assertIs(adapter["paid_service"], False)
        self.assertIs(adapter["replaceable"], True)
        self.assertIs(adapter["sovereign_control_plane"], False)
        self.assertEqual(adapter["tls_and_security"]["ssl_mode"], "strict")
        self.assertIs(adapter["tls_and_security"]["js_detection_preserved"], True)
        self.assertIs(adapter["tls_and_security"]["csp_preserved"], True)

        source = self.manifest["source_adapter"]
        self.assertIs(source["paid_service"], False)
        self.assertIs(source["replaceable"], True)
        self.assertIs(source["sovereign_control_plane"], False)
        self.assertIn("node --test tests/cinematic-entry.test.mjs", source["pre_deploy_tests"])

    def test_monolithic0de_lease_and_portability_contract(self) -> None:
        auth = self.manifest["authorization_and_receipts"]
        self.assertEqual(auth["mandatory_lease_seconds"], 600)
        self.assertEqual(auth["receipt_schema"], "aift.cloudflare-verification-receipt/v1")
        self.assertTrue((ROOT / auth["receipt_script"]).is_file())

        portability = self.manifest["portability_contract"]
        self.assertEqual(portability["cloudflare_runtime_bindings_used"], [])
        self.assertIs(portability["cloudflare_pages_functions_used"], False)
        self.assertIs(portability["rewrite_free_migration"], True)
        self.assertTrue((ROOT / portability["staging_script"]).is_file())

    def test_referenced_files_exist_and_no_secrets_embedded(self) -> None:
        raw = MANIFEST_PATH.read_text(encoding="utf-8")
        for forbidden in ("BEGIN PRIVATE KEY", "Bearer ", "ghp_", "gho_", "CLOUDFLARE_API_TOKEN="):
            self.assertNotIn(forbidden, raw)
        adapter = self.manifest["deployment_adapter"]
        self.assertTrue((ROOT / adapter["workflow"]).is_file())
        self.assertTrue((ROOT / adapter["rollback_script"]).is_file())
        self.assertTrue((ROOT / adapter["tls_and_security"]["headers_manifest"]).is_file())


    def test_signature_modes_are_truthful(self) -> None:
        modes = self.manifest["authorization_and_receipts"]["supported_signature_modes"]
        self.assertEqual(modes, ["ed25519", "unsigned"])
        self.assertNotIn("oidc", MANIFEST_PATH.read_text(encoding="utf-8").lower())


if __name__ == "__main__":
    unittest.main()
