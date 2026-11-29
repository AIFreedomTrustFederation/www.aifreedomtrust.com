"""Regression tests for scripts/build_registry.py and the library pin check."""
import copy
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import build_registry as br  # noqa: E402
import pin_library_content as pin  # noqa: E402

SCHEMA = json.loads(br.SCHEMA.read_text(encoding="utf-8"))


def manifest(app_id):
    return json.loads((br.MANIFESTS / f"{app_id}.aift.app.json").read_text(encoding="utf-8"))


class RegistryTests(unittest.TestCase):
    def test_committed_registry_is_current_and_valid(self):
        registry, errors = br.build()
        self.assertEqual(errors, [])
        self.assertEqual(br.REGISTRY.read_text(encoding="utf-8"), br.render(registry))
        self.assertGreaterEqual(registry["count"], 20)

    def test_every_manifest_validates(self):
        for f in sorted(br.MANIFESTS.glob("*.aift.app.json")):
            self.assertEqual(br.validate(json.loads(f.read_text(encoding="utf-8")), SCHEMA), [], f.name)

    def test_schema_rejects_unknown_fields_and_bad_values(self):
        m = manifest("org.aift.living-universe")
        bad = copy.deepcopy(m)
        bad["surprise"] = True
        bad["status"] = "working"
        bad["source"]["commit"] = "main"
        errs = " ".join(br.validate(bad, SCHEMA))
        self.assertIn("unexpected property 'surprise'", errs)
        self.assertIn("$.status", errs)
        self.assertIn("$.source.commit", errs)

    def test_status_is_never_upgraded(self):
        m = manifest("org.aift.trust-genesis")
        m["status"] = "available"  # a manifest claiming more than its evidence
        readiness, errors = br.assess(m)
        self.assertEqual(errors, [])
        self.assertEqual(readiness["effective"], "planned")
        self.assertTrue(readiness["downgraded"])
        self.assertIsNone(readiness["launch"])

    def test_external_and_native_ceilings(self):
        ext = manifest("org.aift.booksmith-studio")
        ext["status"] = "available"
        self.assertEqual(br.assess(ext)[0]["effective"], "preview")
        native = manifest("org.aift.mobox")
        native["status"] = "available"
        self.assertEqual(br.assess(native)[0]["effective"], "unavailable")

    def test_privileged_permissions_cap_readiness(self):
        m = manifest("org.aift.living-universe")
        m["permissions"].append({"id": "financial", "reason": "x", "required": True})
        self.assertEqual(br.assess(m)[0]["effective"], "experimental")

    def test_self_commit_only_for_this_repository(self):
        m = manifest("org.aift.biozone")
        m["source"]["commit"] = "self"
        _, errors = br.assess(m)
        self.assertTrue(any("only allowed" in e for e in errors))

    def test_entry_path_cannot_escape_site(self):
        m = manifest("org.aift.living-universe")
        m["entry"]["path"] = "../../etc/passwd"
        _, errors = br.assess(m)
        self.assertTrue(any("escapes" in e for e in errors))

    def test_missing_entry_file_downgrades(self):
        m = manifest("org.aift.living-universe")
        m["entry"]["views"][0]["path"] = "does-not-exist.html"
        self.assertEqual(br.assess(m)[0]["effective"], "planned")

    def test_local_service_must_be_loopback(self):
        m = manifest("org.aift.runtime.local-inference")
        m["entry"]["url"] = "http://203.0.113.5:8080"
        _, errors = br.assess(m)
        self.assertTrue(any("loopback" in e for e in errors))

    def test_library_pin_check_passes(self):
        self.assertEqual(pin.check(), 0)


if __name__ == "__main__":
    unittest.main()
