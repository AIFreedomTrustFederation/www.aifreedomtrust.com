"""Offline fixtures for the committed gateway commissioning state."""
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import mcp_commissioning as mc  # noqa: E402

GOOD_TOML = """
name = "aift-mcp-gateway"
[[durable_objects.bindings]]
name = "ACCOUNTS"
class_name = "AccountStore"
[[durable_objects.bindings]]
name = "WORKSPACE"
class_name = "WorkspaceStore"
[exports.AccountStore]
type = "durable-object"
storage = "sqlite"
[exports.WorkspaceStore]
type = "durable-object"
storage = "sqlite"
"""
GOOD_JSON = {"schema": "aift.mcp-commissioning.v1", "worker": "aift-mcp-gateway",
             "autoDeploy": "enabled", "fiamInbox": "verified"}


def fixture(toml=GOOD_TOML, raw=None):
    d = Path(tempfile.mkdtemp())
    (d / "wrangler.toml").write_text(toml, encoding="utf-8")
    (d / "commissioning.json").write_text(
        raw if isinstance(raw, str) else json.dumps(GOOD_JSON if raw is None else raw), encoding="utf-8")
    return d


class CommissioningTests(unittest.TestCase):
    def refused(self, code, **kw):
        with self.assertRaises(mc.Refused) as ctx:
            mc.read(fixture(**kw))
        self.assertEqual(str(ctx.exception), code)

    def test_repository_state_is_valid(self):
        state = mc.read()
        self.assertEqual(state["lifecycle"], "declarative-sqlite")
        self.assertIn(state["auto_deploy"], mc.AUTO)
        self.assertIn(state["fiam_inbox"], mc.INBOX)

    def test_good_fixture(self):
        self.assertEqual(mc.read(fixture()), {"lifecycle": "declarative-sqlite",
                                              "auto_deploy": "enabled", "fiam_inbox": "verified"})

    def test_legacy_migrations_refused(self):
        self.refused("legacy_migrations", toml=GOOD_TOML + '\n[[migrations]]\ntag = "v1"\nnew_classes = ["AccountStore"]\n')

    def test_kv_storage_refused(self):
        self.refused("durable_object_storage", toml=GOOD_TOML.replace('storage = "sqlite"', 'storage = "kv"', 1))

    def test_extra_class_refused(self):
        self.refused("durable_object_classes", toml=GOOD_TOML + '\n[[durable_objects.bindings]]\nname = "X"\nclass_name = "Other"\n')

    def test_wrong_worker_refused(self):
        self.refused("worker_name", toml=GOOD_TOML.replace("aift-mcp-gateway", "other"))

    def test_unknown_values_refused(self):
        self.refused("auto_deploy_value", raw={**GOOD_JSON, "autoDeploy": "yes"})
        self.refused("fiam_inbox_value", raw={**GOOD_JSON, "fiamInbox": "true"})
        self.refused("commissioning_fields", raw={**GOOD_JSON, "approvedSha": "a" * 40})
        self.refused("commissioning_identity", raw={**GOOD_JSON, "worker": "other"})
        self.refused("unreadable", raw="{not json")


if __name__ == "__main__":
    unittest.main()
