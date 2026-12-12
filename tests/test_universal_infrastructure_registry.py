"""Contract checks for the canonical universal infrastructure registry."""
import json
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
                         "this_registry")
        self.assertTrue(rules["desired_and_observed_state_are_separate"])
        self.assertTrue(rules["stable_ids_are_required"]["ids_are_immutable"])
        self.assertTrue(rules["ownership_is_required"])
        self.assertTrue(rules["verification_contracts_are_required"])
        self.assertTrue(rules["secret_values_are_prohibited"])
        self.assertTrue(rules["production_mutations_require_human_approval"])
        self.assertEqual(
            {source["schema"] for source in REGISTRY["source_registries"]},
            {"aift.repository-catalog.v1", "aift-federation-registry/2-public"},
        )
        self.assertTrue(all(source["uri"] for source in REGISTRY["source_registries"]))

    def test_reconciled_resources_have_stable_ids_and_both_states(self):
        entries = REGISTRY["entries"]
        entries_by_id = {entry["id"]: entry for entry in entries}
        ids = list(entries_by_id)
        self.assertEqual(len(ids), len(set(ids)))
        self.assertEqual(
            set(ids),
            {
                "aift:repo/www.aifreedomtrust.com",
                "aift:dns-zone/aifreedomtrust.com",
                "aift:workflow/cloudflare-dns-health",
            },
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
        self.assertFalse(workflow["desired"]["production_dns_mutations"])
        self.assertIn("--self-test", workflow["verification"]["self_test_command"])
        self.assertIn("--ci", workflow["verification"]["live_read_only_command"])
        self.assertIn("CLOUDFLARE_DNS_READ_TOKEN", workflow["verification"]["credential_ref"])

    @classmethod
    def _contains_secret_value_field(cls, value):
        forbidden = {"credential_value", "secret_value", "token_value", "api_key_value"}
        if isinstance(value, dict):
            return any(
                key.lower() in forbidden or cls._contains_secret_value_field(child)
                for key, child in value.items()
            )
        if isinstance(value, list):
            return any(cls._contains_secret_value_field(child) for child in value)
        return False


if __name__ == "__main__":
    unittest.main()
