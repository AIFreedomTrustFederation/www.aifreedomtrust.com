"""Offline fixtures for the committed Federation Verifier commissioning state."""
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import verifier_commissioning as vc  # noqa: E402

GOOD_TOML = """
name = "aift-federation-verifier"
[[durable_objects.bindings]]
name = "VERIFIER"
class_name = "VerifierReceipt"
[exports.VerifierReceipt]
type = "durable-object"
storage = "sqlite"
"""
GOOD_JSON = {"schema": "aift.verifier-commissioning.v1", "worker": "aift-federation-verifier",
             "deploy": "enabled"}


def fixture(toml=GOOD_TOML, raw=None):
    d = Path(tempfile.mkdtemp())
    (d / "wrangler.toml").write_text(toml, encoding="utf-8")
    (d / "commissioning.json").write_text(
        raw if isinstance(raw, str) else json.dumps(GOOD_JSON if raw is None else raw), encoding="utf-8")
    return d


class VerifierCommissioningTests(unittest.TestCase):
    def refused(self, code, **kw):
        with self.assertRaises(vc.Refused) as ctx:
            vc.read(fixture(**kw))
        self.assertEqual(str(ctx.exception), code)

    def test_committed_repository_state(self):
        self.assertEqual(vc.read(), {"lifecycle": "declarative-sqlite", "deploy": "enabled"})

    def test_switched_off(self):
        self.assertEqual(vc.read(fixture(raw=dict(GOOD_JSON, deploy="disabled")))["deploy"], "disabled")

    def test_identity_and_fields(self):
        self.refused("commissioning_identity", raw=dict(GOOD_JSON, worker="aift-mcp-gateway"))
        self.refused("commissioning_fields", raw=dict(GOOD_JSON, approvedSha="0" * 40))
        self.refused("deploy_value", raw=dict(GOOD_JSON, deploy="yes"))
        self.refused("unreadable", raw="{not json")

    def test_lifecycle_is_derived(self):
        self.refused("legacy_migrations", toml=GOOD_TOML + '[[migrations]]\ntag = "v1"\n')
        self.refused("durable_object_storage", toml=GOOD_TOML.replace('storage = "sqlite"', 'storage = "kv"'))
        self.refused("durable_object_classes", toml=GOOD_TOML.replace("VerifierReceipt\"\n[exports", "Other\"\n[exports"))
        self.refused("worker_name", toml=GOOD_TOML.replace("aift-federation-verifier", "other"))


if __name__ == "__main__":
    unittest.main()
