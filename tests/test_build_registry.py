"""Regression tests for scripts/build_registry.py and the library pin check."""
import copy
import hashlib
import tempfile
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

    def test_only_the_gateway_may_be_a_loopback_origin(self):
        m = manifest("org.aift.aetherion")
        self.assertEqual([o for o in m["network"]["origins"] if "127.0.0.1" in o or "localhost" in o],
                         ["http://127.0.0.1:8796"])
        for legacy in ("http://127.0.0.1:8794", "http://127.0.0.1:8080", "http://127.0.0.1:18080",
                       "http://localhost:8794", "http://[::1]:8080", "http://127.0.0.2:8796"):
            bad = copy.deepcopy(m)
            bad["network"]["origins"].append(legacy)
            _, errors = br.assess(bad)
            self.assertTrue(any("loopback origin" in e for e in errors), legacy)
        for f in sorted(br.MANIFESTS.glob("*.aift.app.json")):
            _, errors = br.assess(json.loads(f.read_text(encoding="utf-8")))
            self.assertFalse(any("loopback origin" in e for e in errors), f.name)

    def test_library_pin_check_passes(self):
        self.assertEqual(pin.check(), 0)


class RepoManifestTests(unittest.TestCase):
    """Repo-owned aift.app.json: preferred when valid, central fallback otherwise."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.orig = (br.REPO_MANIFESTS, br.LOCK)
        br.REPO_MANIFESTS = Path(self.tmp.name)
        br.LOCK = br.REPO_MANIFESTS / "lock.json"

    def tearDown(self):
        br.REPO_MANIFESTS, br.LOCK = self.orig
        self.tmp.cleanup()

    def stage(self, app_id, data, repository=None, sha=None):
        raw = data if isinstance(data, bytes) else json.dumps(data).encode()
        (br.REPO_MANIFESTS / f"{app_id}.aift.app.json").write_bytes(raw)
        lock = json.loads(br.LOCK.read_text()) if br.LOCK.exists() else {}
        lock[app_id] = {"repository": repository or "AIFreedomTrustFederation/AIFT-Genesis", "commit": "a" * 40,
                        "url": "https://raw.githubusercontent.com/x/y/" + "a" * 40 + "/aift.app.json",
                        "status": "found", "sha256": sha or hashlib.sha256(raw).hexdigest()}
        br.LOCK.write_text(json.dumps(lock))

    def app(self, registry, app_id):
        return next(a for a in registry["apps"] if a["id"] == app_id)

    def test_valid_repo_manifest_is_preferred_and_pinned_to_fetch_commit(self):
        m = manifest("org.aift.trust-genesis")
        m["description"] = "Declared by the repository itself."
        self.stage(m["id"], m)
        registry, errors = br.build()
        self.assertEqual(errors, [])
        a = self.app(registry, m["id"])
        self.assertEqual(a["description"], "Declared by the repository itself.")
        self.assertEqual(a["source"]["commit"], "a" * 40)
        self.assertEqual(a["readiness"]["manifest"]["origin"], "repository")

    def test_new_app_needs_no_shell_change(self):
        m = manifest("org.aift.trust-genesis")
        m["id"] = "org.example.new-app"
        before = br.build()[0]["count"]
        self.stage(m["id"], m)
        registry, errors = br.build()
        self.assertEqual(errors, [])
        self.assertEqual(registry["count"], before + 1)
        self.assertEqual(self.app(registry, m["id"])["readiness"]["effective"], "planned")

    def test_malformed_repo_manifest_falls_back_to_central(self):
        self.stage("org.aift.trust-genesis", b"{not json")
        registry, errors = br.build()
        self.assertEqual(errors, [])
        r = self.app(registry, "org.aift.trust-genesis")["readiness"]["manifest"]
        self.assertEqual(r["origin"], "central")
        self.assertIn("unreadable", r["reason"])

    def test_tampered_bytes_fall_back(self):
        self.stage("org.aift.trust-genesis", manifest("org.aift.trust-genesis"), sha="0" * 64)
        r = self.app(br.build()[0], "org.aift.trust-genesis")["readiness"]["manifest"]
        self.assertIn("do not match lock", r["reason"])

    def test_repo_cannot_claim_builtin_or_site_files(self):
        m = manifest("org.aift.trust-genesis")
        m["entry"] = {"kind": "builtin", "module": "settings", "path": None, "url": None, "views": []}
        m["status"] = "available"
        self.stage(m["id"], m)
        registry, errors = br.build()
        self.assertEqual(errors, [])
        a = self.app(registry, m["id"])
        self.assertIn("reserved for reviewed central", a["readiness"]["manifest"]["reason"])
        self.assertEqual(a["readiness"]["effective"], "planned")

    def test_repo_cannot_impersonate_another_repository(self):
        m = manifest("org.aift.trust-genesis")
        self.stage(m["id"], m, repository="AIFreedomTrustFederation/VPS")
        r = self.app(br.build()[0], m["id"])["readiness"]["manifest"]
        self.assertIn("does not match the repository", r["reason"])

    def test_schema_violation_in_repo_manifest_falls_back(self):
        m = manifest("org.aift.trust-genesis")
        m["permissions"].append({"id": "root", "reason": "x", "required": True})
        self.stage(m["id"], m)
        r = self.app(br.build()[0], m["id"])["readiness"]["manifest"]
        self.assertIn("schema", r["reason"])


class PolicyTests(unittest.TestCase):
    def test_stale_evidence_downgrades(self):
        m = manifest("org.aift.living-universe")
        r, errors = br.assess(m, as_of="2027-06-01")
        self.assertEqual(errors, [])
        self.assertEqual(r["effective"], "experimental")
        self.assertTrue(any("stale evidence" in c["check"] for c in r["checks"]))

    def test_fresh_evidence_keeps_status(self):
        m = manifest("org.aift.living-universe")
        self.assertEqual(br.assess(m, as_of=m["verification"]["evidence"][0]["date"])[0]["effective"], "available")

    def test_latest_failure_downgrades(self):
        m = manifest("org.aift.living-universe")
        d = m["verification"]["evidence"][0]["date"]
        m["verification"]["evidence"].append({"kind": "ci", "ref": "run 1", "result": "fail", "date": d})
        self.assertEqual(br.assess(m)[0]["effective"], "experimental")

    def test_incompatible_api_is_unavailable(self):
        m = manifest("org.aift.living-universe")
        m["api"]["aiftAppApi"] = "9.0"
        r = br.assess(m)[0]
        self.assertEqual(r["effective"], "unavailable")
        self.assertIsNone(r["launch"])

    def test_privilege_escalation_cannot_stay_available(self):
        for perm in ("financial", "admin", "device.actuators"):
            m = manifest("org.aift.system.settings")
            m["permissions"].append({"id": perm, "reason": "x", "required": True})
            self.assertEqual(br.assess(m)[0]["effective"], "experimental", perm)

    def _apps(self, *pairs):
        apps = []
        for app_id, deps, level in pairs:
            apps.append({"id": app_id, "requiredServices": deps, "optionalServices": [],
                         "readiness": {"declared": "available", "effective": level, "downgraded": False,
                                       "launch": "builtin" if level == "available" else None, "checks": []}})
        return apps

    def test_dependency_failure_downgrades_dependent(self):
        apps = self._apps(("a", ["b"], "available"), ("b", [], "planned"))
        errors = []
        br.apply_dependencies(apps, errors)
        self.assertEqual(errors, [])
        self.assertEqual(apps[0]["readiness"]["effective"], "planned")
        self.assertIsNone(apps[0]["readiness"]["launch"])

    def test_dependency_cycle_and_unknown_are_errors(self):
        apps = self._apps(("a", ["b"], "available"), ("b", ["a", "zzz"], "available"))
        errors = []
        br.apply_dependencies(apps, errors)
        self.assertTrue(any("cycle" in e for e in errors))
        self.assertTrue(any("unknown app zzz" in e for e in errors))

    def test_license_metadata_recorded(self):
        registry, _ = br.build()
        a = next(x for x in registry["apps"] if x["id"] == "org.aift.trust-genesis")
        self.assertEqual(a["readiness"]["licensing"]["spdx"], "Unlicense")
        self.assertEqual(registry["licensing"]["asserted"] + registry["licensing"]["notAsserted"], registry["count"])


class McpManifestTests(unittest.TestCase):
    """The optional Federation MCP block: schema shape plus the builder rules."""

    def mcp_manifest(self, **over):
        m = manifest("org.aift.booksmith-library")
        for k, v in over.items():
            if k in ("identity", "endpoint", "scopes", "tools"):
                if k == "identity":
                    m["identity"]["required"] = v
                elif k == "endpoint":
                    m["mcp"]["endpoint"] = v
                elif k == "scopes":
                    m["mcp"]["authScopes"] = v
                elif k == "tools":
                    m["mcp"]["tools"] = v
            else:
                m[k] = v
        return m

    def test_booksmith_registration_is_valid_and_complete(self):
        m = manifest("org.aift.booksmith-library")
        self.assertEqual(br.validate(m, SCHEMA), [])
        self.assertEqual(br.validate_mcp(m), [])
        self.assertEqual(m["identity"]["required"], "participant")
        self.assertEqual(m["mcp"]["endpoint"], "/mcp/booksmith")
        self.assertEqual(m["mcp"]["protocol"], "aift-mcp/0.1")
        self.assertEqual(m["mcp"]["transport"], "streamable-http")
        self.assertEqual(m["storage"]["kind"], "server")
        names = [t["name"] for t in m["mcp"]["tools"]]
        self.assertEqual(len(names), 16)
        self.assertEqual(len(set(names)), 16)
        self.assertTrue(all(n.startswith("booksmith.") for n in names))
        self.assertTrue(set(m["mcp"]["authScopes"]) <= br.MCP_SCOPES)
        # the committed registry must carry the block through unchanged
        registry, errors = br.build()
        self.assertEqual(errors, [])
        entry = next(a for a in registry["apps"] if a["id"] == "org.aift.booksmith-library")
        self.assertEqual(entry["mcp"]["endpoint"], "/mcp/booksmith")
        self.assertEqual(entry["identity"]["required"], "participant")
        self.assertEqual(len(entry["mcp"]["tools"]), 16)

    def test_mcp_requires_a_real_identity(self):
        for identity in ("guest", "none"):
            m = self.mcp_manifest(identity=identity)
            self.assertEqual(br.validate(m, SCHEMA), [])  # the schema alone cannot see the rule
            errs = br.validate_mcp(m)
            self.assertTrue(any("participant" in e for e in errs), identity)
            self.assertTrue(br.validate(m, SCHEMA) + br.validate_mcp(m))

    def test_mcp_endpoint_shape(self):
        for endpoint in ("/mcp/Booksmith", "/mcp/", "/mcp/a/b", "https://x/mcp/a", "/mcp/a?x=1", ""):
            with self.subTest(endpoint=endpoint):
                self.assertTrue(br.validate_mcp(self.mcp_manifest(endpoint=endpoint)))

    def test_mcp_scope_allowlist(self):
        for scopes in (["booksmith:finance"], [], ["booksmith:read", "booksmith:finance"], None):
            with self.subTest(scopes=scopes):
                self.assertTrue(br.validate_mcp(self.mcp_manifest(scopes=scopes)))

    def test_mcp_tools_shape(self):
        for tools in ([], [{"name": "booksmith.a"}], [{"name": "booksmith.a", "title": "t"}],
                      [{"name": "booksmith.a"}, {"name": "booksmith.a"}],
                      [{"name": 42, "title": "t", "description": "d"}],
                      [{"name": "booksmith.a", "title": "t", "description": "d", "extra": 1}]):
            with self.subTest(tools=tools):
                self.assertTrue(br.validate_mcp(self.mcp_manifest(tools=tools)))
        good = manifest("org.aift.booksmith-library")["mcp"]["tools"]
        self.assertEqual(br.validate_mcp(self.mcp_manifest(tools=good)), [])


if __name__ == "__main__":
    unittest.main()
