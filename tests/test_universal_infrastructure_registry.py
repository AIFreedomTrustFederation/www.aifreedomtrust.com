"""Contract checks for the canonical universal infrastructure registry."""
import json
import re
from datetime import datetime, timezone
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REGISTRY = json.loads(
    (ROOT / "registry/universal-infrastructure-registry.v1.json").read_text(encoding="utf-8")
)


class UniversalInfrastructureRegistryTests(unittest.TestCase):
    def test_contract_rules_and_source_registries(self):
        self.assertEqual(REGISTRY["schema"], "aift.universal-infrastructure-registry.v1")
        self.assertEqual(REGISTRY["version"], 1)
        rules = REGISTRY["rules"]
        self.assertEqual(rules["single_authoritative_contract"]["infrastructure_state_authority"],
                         "listed_contracts_only")
        self.assertIs(rules["desired_and_observed_state_are_separate"], True)
        self.assertIs(rules["stable_ids_are_required"]["ids_are_immutable"], True)
        self.assertIs(rules["ownership_is_required"], True)
        self.assertIs(rules["verification_contracts_are_required"], True)
        self.assertIs(rules["secret_values_are_prohibited"], True)
        self.assertIs(rules["production_mutations_require_human_approval"], True)
        self.assertEqual(
            {source["schema"] for source in REGISTRY["source_registries"]},
            {"aift.repository-catalog.v1", "aift-federation-registry/2-public"},
        )
        self.assertTrue(all(source["uri"] for source in REGISTRY["source_registries"]))
        source_ids = [source["id"] for source in REGISTRY["source_registries"]]
        self.assertEqual(len(source_ids), len(set(source_ids)))
        self.assertIs(rules["stable_ids_are_required"]["renames_preserve_ids"], True)

    def test_reconciled_resources_have_stable_ids_and_both_states(self):
        entries = REGISTRY["entries"]
        entries_by_id = {entry["id"]: entry for entry in entries}
        ids = [entry["id"] for entry in entries]
        self.assertEqual(len(ids), len(set(ids)))
        self.assertTrue(
            set(ids).issuperset(
            {
                "aift:repo/www.aifreedomtrust.com",
                "aift:dns-zone/aifreedomtrust.com",
                "aift:workflow/cloudflare-dns-health",
            })
        )
        for entry in entries:
            with self.subTest(entry=entry["id"]):
                self.assertTrue(entry["owner"])
                self.assertTrue(entry["desired"])
                self.assertTrue(entry["observed"])
                self.assertTrue(entry["verification"])
                self.assertFalse(self._contains_secret_value_field(entry))
        known_registries = {source["id"] for source in REGISTRY["source_registries"]}
        self.assertTrue(all(
            source_ref["registry_id"] in known_registries
            for entry in entries
            for source_ref in entry.get("source_refs", [])
        ))

    def test_biozoe_record_and_read_only_verification_contract(self):
        entries = {entry["id"]: entry for entry in REGISTRY["entries"]}
        dns = entries["aift:dns-zone/aifreedomtrust.com"]
        workflow = entries["aift:workflow/cloudflare-dns-health"]
        record = dns["desired"]["records"][0]
        self.assertEqual(record, {
            "name": "biozoe.aifreedomtrust.com",
            "type": "CNAME",
            "target": "aifreedomtrustfederation.github.io",
            "proxied": False,
        })
        self.assertEqual(dns["observed"]["records"], [record])
        self.assertIs(workflow["desired"]["production_dns_mutations"], False)
        self.assertIn("--self-test", workflow["verification"]["self_test_command"])
        self.assertIn("--ci", workflow["verification"]["live_read_only_command"])
        self.assertIn("CLOUDFLARE_DNS_READ_TOKEN", workflow["verification"]["credential_ref"])

    @classmethod
    def _contains_secret_value_field(cls, value):
        forbidden = {"credential_value", "secret_value", "token_value", "api_key_value", "password", "private_key", "access_token"}
        if isinstance(value, dict):
            return any(
                key.lower() in forbidden or cls._contains_secret_value_field(child)
                for key, child in value.items()
            )
        if isinstance(value, list):
            return any(cls._contains_secret_value_field(child) for child in value)
        if isinstance(value, str):
            # Known credential shapes only; do not misclassify commit/blob SHAs.
            return bool(re.search(
                r"(?:gh[pousr]_|github_pat_|cfat_)[A-Za-z0-9_-]{12,}|-----BEGIN [A-Z ]*PRIVATE KEY-----",
                value,
            ))
        return False

    def test_partial_coverage_and_dated_observations(self):
        self.assertEqual(REGISTRY["authority"]["coverage"], "partial")
        self.assertIs(REGISTRY["rules"]["unlisted_resources_are_out_of_scope"], True)
        self.assertIs(REGISTRY["rules"]["observed_state_is_historical_snapshot"], True)
        self.assertIs(REGISTRY["rules"]["registry_is_read_only"], True)
        for entry in REGISTRY["entries"]:
            observed = entry["observed"]
            stamp = datetime.fromisoformat(observed["observed_at"].replace("Z", "+00:00"))
            self.assertEqual(stamp.utcoffset(), timezone.utc.utcoffset(None))
            self.assertLessEqual(stamp, datetime.now(timezone.utc))
            self.assertTrue(observed["evidence"])
            for url in observed["evidence"]:
                self.assertRegex(url, r"\Ahttps://github\.com/AIFreedomTrustFederation/www\.aifreedomtrust\.com/actions/runs/[1-9][0-9]*\Z")
            self.assertRegex(observed["evidence_source_commit"], r"^[0-9a-f]{40}$")
            self.assertNotIn("head_commit", observed)
            if entry["kind"] == "dns_zone":
                for state in (entry["desired"], observed):
                    self.assertEqual(state["coverage"], "partial")
                    self.assertEqual(state["records_scope"], "verified_subset")

    def test_reference_integrity_and_secret_shapes(self):
        entries = REGISTRY["entries"]
        by_id = {entry["id"]: entry for entry in entries}
        prefix = {"repository": "repo", "dns_zone": "dns-zone",
                  "github_actions_workflow": "workflow"}
        for entry in entries:
            self.assertRegex(entry["id"], rf"^aift:{prefix[entry['kind']]}/[a-z0-9][a-z0-9._/-]*$")
            verification = entry["verification"]
            if "workflow_id" in verification:
                self.assertEqual(by_id[verification["workflow_id"]]["kind"], "github_actions_workflow")
            if "workflow_path" in verification:
                self.assertEqual(verification["workflow_path"], entry["desired"]["path"])
                self.assertTrue((ROOT / verification["workflow_path"]).is_file())
        for source in REGISTRY["source_registries"]:
            self.assertRegex(source["reviewed_commit"], r"^[0-9a-f]{40}$")
            self.assertRegex(source["reviewed_blob"], r"^[0-9a-f]{40}$")
            self.assertEqual(source["reviewed_uri"],
                             source["uri"].replace("/blob/main/", "/blob/" + source["reviewed_commit"] + "/"))
        self.assertFalse(self._contains_secret_value_field(REGISTRY))
        for sample in ({"credential_ref": "ghp_" + "x" * 36},
                       {"nested": [{"value": "cfat_" + "x" * 32}]},
                       {"secret_value": "synthetic"}):
            self.assertTrue(self._contains_secret_value_field(sample))
        self.assertFalse(self._contains_secret_value_field({"commit": "a" * 40}))


if __name__ == "__main__":
    unittest.main()
