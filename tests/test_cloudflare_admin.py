"""cloudflare_admin.py against a fake Cloudflare API (no network)."""

import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import cloudflare_admin as ca  # noqa: E402


class FakeAPI:
    def __init__(self, settings, rules):
        self.settings, self.rules, self.writes = dict(settings), {k: list(v) for k, v in rules.items()}, []

    def __call__(self, method, path, body=None):
        if "/settings/" in path:
            name = path.rsplit("/", 1)[1]
            if method == "PATCH":
                self.writes.append((name, body["value"]))
                self.settings[name] = body["value"]
            return {"success": True, "result": {"value": self.settings.get(name)}}
        if "/rulesets/phases/" in path:
            phase = path.split("/phases/")[1].split("/")[0]
            if method == "PUT":
                self.writes.append((phase, body["rules"]))
                self.rules[phase] = body["rules"]
            return {"success": True, "result": {"rules": self.rules.get(phase, [])}}
        return {"success": True, "result": {}}


class AdminTests(unittest.TestCase):
    def test_config_files_are_valid_and_keep_well_known_exception(self):
        for name in ("zone-settings.json", "redirects.json", "cache-rules.json"):
            json.loads((ROOT / "cloudflare" / name).read_text())
        rules = ca.desired("redirects.json")["rules"]
        self.assertTrue(any("/.well-known" in r["expression"] and r["action_parameters"]["from_value"]["status_code"] == 301 for r in rules))
        self.assertEqual(ca.EXPECTED["browser_cache_ttl"], 0)

    def test_plan_changes_nothing_apply_fixes_drift(self):
        fake = FakeAPI({**ca.EXPECTED, "browser_cache_ttl": 14400}, {})
        ca.call = fake
        plan = ca.apply_zone_settings("z", apply=False)
        self.assertEqual([c["setting"] for c in plan["changes"]], ["browser_cache_ttl"])
        self.assertEqual(fake.writes, [])
        done = ca.apply_zone_settings("z", apply=True)
        self.assertTrue(done["ok"])
        self.assertEqual(fake.writes, [("browser_cache_ttl", 0)])

    def test_rules_only_written_when_different(self):
        live = [dict(r, id="x", version="2") for r in ca.desired("redirects.json")["rules"]]
        fake = FakeAPI(ca.EXPECTED, {"http_request_dynamic_redirect": live})
        ca.call = fake
        self.assertFalse(ca.apply_rules("z", "apply-redirects", apply=True)["changed"])
        self.assertEqual(fake.writes, [])
        fake.rules["http_request_dynamic_redirect"] = []
        res = ca.apply_rules("z", "apply-redirects", apply=True)
        self.assertTrue(res["changed"] and res["ok"])
        self.assertEqual(len(res["after"]), 1)


class AuditTests(unittest.TestCase):
    def test_audit_reads_every_desired_setting(self):
        fake = FakeAPI({**ca.EXPECTED, "security_header": {"strict_transport_security": {"enabled": True}}},
                       {"http_request_dynamic_redirect": ca.desired("redirects.json")["rules"]})
        ca.call = fake
        out = ca.audit("z", None)
        self.assertEqual(out["drift"], [])
        for name in ca.EXPECTED:
            self.assertIn(name, out["settings"])


class TokenStatusTests(unittest.TestCase):
    def test_warns_before_expiry_without_exposing_values(self):
        import os
        from datetime import datetime, timedelta, timezone
        soon = (datetime.now(timezone.utc) + timedelta(days=10)).strftime("%Y-%m-%dT%H:%M:%SZ")
        ca.call = lambda m, p, b=None, token=None: {"success": True, "result": {"status": "active", "expires_on": soon if token == "A" else None}}
        os.environ.update(CLOUDFLARE_ADMIN_TOKEN="A", CLOUDFLARE_PURGE_TOKEN="P")
        out = ca.token_status("acct")
        self.assertEqual(len(out["warnings"]), 1)
        self.assertIn("CLOUDFLARE_ADMIN_TOKEN expires in", out["warnings"][0])
        self.assertNotIn('"A"', json.dumps(out))


class IsolationTests(unittest.TestCase):
    def test_only_the_admin_workflow_can_reach_the_admin_token(self):
        for wf in (ROOT / ".github" / "workflows").glob("*.yml"):
            text = wf.read_text(encoding="utf-8")
            if wf.name == "cloudflare-sync.yml":
                self.assertNotIn("pull_request", text)
                self.assertIn("--mode plan", text)
                continue
            if wf.name == "cloudflare-admin.yml":
                self.assertIn("workflow_dispatch", text)
                self.assertNotIn("pull_request", text)
                self.assertIn("Require a recent plan before apply", text)
                continue
            self.assertNotIn("CLOUDFLARE_ADMIN_TOKEN", text, wf.name)
            self.assertNotIn("cloudflare-admin", text.replace("cloudflare-admin.yml", ""), wf.name)


if __name__ == "__main__":
    unittest.main()
