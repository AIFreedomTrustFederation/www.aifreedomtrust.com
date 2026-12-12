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


class EmailRoutingPlanTests(unittest.TestCase):
    """apply-email-routing: additive, destination never exposed, plan before apply."""

    WANT = ca.desired("email-routing.json")
    DEST = [{"email": "owner.mailbox@gmail.example", "verified": "2026-12-01T00:00:00Z"}]

    def rule(self, addr, dest="owner.mailbox@gmail.example", enabled=True):
        return {"enabled": enabled, "matchers": [{"type": "literal", "field": "to", "value": addr}],
                "actions": [{"type": "forward", "value": [dest]}]}

    def test_plans_all_five_when_none_exist_and_masks_destination(self):
        plan = ca.plan_email_routing(self.WANT, [], self.DEST, {"enabled": False})
        self.assertEqual(len(plan["create"]), 5)
        public = json.dumps(plan["report"])
        self.assertNotIn("owner.mailbox", public)
        self.assertNotIn("gmail.example", public)
        self.assertEqual(set(plan["report"]["to_create"]), {a for a in self.WANT["addresses"]})

    def test_existing_matching_rule_is_kept_and_conflicts_are_never_overwritten(self):
        rules = [self.rule("support@aifreedomtrust.com"), self.rule("security@aifreedomtrust.com", dest="someone@else.example")]
        plan = ca.plan_email_routing(self.WANT, rules, self.DEST, None)
        self.assertEqual(plan["report"]["addresses"]["support@aifreedomtrust.com"], "ok")
        self.assertEqual(plan["report"]["addresses"]["security@aifreedomtrust.com"], "conflict-left-unchanged")
        self.assertNotIn("security@aifreedomtrust.com", plan["report"]["to_create"])
        self.assertNotIn("support@aifreedomtrust.com", plan["report"]["to_create"])

    def test_blocks_without_exactly_one_verified_destination(self):
        for dests in ([], self.DEST + [{"email": "b@x.example", "verified": "2026-12-01T00:00:00Z"}], [{"email": "c@x.example", "verified": None}]):
            plan = ca.plan_email_routing(self.WANT, [], dests, None)
            self.assertIn("blocked", plan["report"])
            self.assertEqual(plan["create"], [])

    def test_rejects_addresses_outside_the_zone(self):
        with self.assertRaises(ValueError):
            ca.plan_email_routing({**self.WANT, "addresses": ["help@other.example"]}, [], self.DEST, None)

    BINDING = {"authorized_destination": "owner.mailbox@gmail.example",
               "plan_key": "synthetic-test-key-not-for-production-123456",
               "source_sha": "a" * 40}

    def test_apply_only_posts_new_rules(self):
        posted = []

        def fake(method, path, body=None):
            if method == "POST":
                posted.append(body)
                return {"success": True, "result": {}, "errors": [{"message": "owner.mailbox@gmail.example"}]}
            if path.endswith("/email/routing/addresses?per_page=50"):
                return {"success": True, "result": self.DEST}
            if "/email/routing/rules?" in path:
                return {"success": True, "result": [self.rule("support@aifreedomtrust.com")]}
            if path.endswith("/catch_all"):
                return {"success": True, "result": {"enabled": False}}
            return {"success": True, "result": {"enabled": True}}

        orig = ca.call
        ca.call = fake
        try:
            planned = ca.apply_email_routing("zone", "acct", apply=False, **self.BINDING)
            self.assertTrue(planned["ok"])
            self.assertEqual(posted, [])
            applied = ca.apply_email_routing("zone", "acct", apply=True,
                                            reviewed_digest=planned["plan_digest"], **self.BINDING)
        finally:
            ca.call = orig
        self.assertTrue(applied["ok"])
        self.assertEqual(len(posted), 4)
        self.assertTrue(all(b["actions"][0]["type"] == "forward" for b in posted))
        self.assertNotIn("owner.mailbox", json.dumps(applied))


    def test_truncated_routing_inventory_never_posts(self):
        for metadata in ({"total_count": 51, "page": 1, "total_pages": 2}, {}):
            with self.subTest(metadata=metadata):
                posted = []
                def fake(method, path, body=None):
                    if method == "POST":
                        posted.append(body)
                    if "/rules?" in path:
                        return {"success": True, "result": [], "result_info": metadata}
                    if "/addresses?" in path:
                        return {"success": True, "result": self.DEST}
                    return {"success": True, "result": {"enabled": not path.endswith("/catch_all")}}
                orig = ca.call
                ca.call = fake
                try:
                    self.assertFalse(ca.apply_email_routing("zone", "acct", True)["ok"])
                finally:
                    ca.call = orig
                self.assertEqual(posted, [])

    def test_incomplete_routing_reads_never_post(self):
        for failed in ("rules", "destinations", "catch_all", "status", "disabled"):
            with self.subTest(failed=failed):
                posted = []

                def fake(method, path, body=None):
                    if method == "POST":
                        posted.append(body)
                        return {"success": True}
                    if "/addresses?" in path:
                        name, result = "destinations", self.DEST
                    elif "/rules?" in path:
                        name, result = "rules", []
                    elif path.endswith("/catch_all"):
                        name, result = "catch_all", {"enabled": False}
                    else:
                        name, result = "status", {"enabled": failed != "disabled"}
                    return {"success": name != failed, "result": result}

                orig = ca.call
                ca.call = fake
                try:
                    for apply in (False, True):
                        self.assertFalse(ca.apply_email_routing("zone", "acct", apply)["ok"])
                finally:
                    ca.call = orig
                self.assertEqual(posted, [])

    def test_ambiguous_or_extra_actions_are_conflicts(self):
        addr = "support@aifreedomtrust.com"
        good = self.rule(addr)
        extra = self.rule(addr)
        extra["actions"].append({"type": "worker", "value": ["synthetic"]})
        for rules in ([good, self.rule(addr, dest="other@example.test")], [extra]):
            with self.subTest(rules=rules):
                plan = ca.plan_email_routing(self.WANT, rules, self.DEST, None)
                self.assertEqual(plan["report"]["addresses"][addr], "conflict-left-unchanged")
                self.assertNotIn(addr, plan["report"]["to_create"])

    def test_malformed_destination_verification_is_blocked(self):
        for dest in ({"email": "x@example.test", "verified": "false"},
                     {"email": "x@example.test", "verified": True},
                     {"email": "x@example.test", "verified": "2026-12-01"},
                     {"email": "x@example.test", "verified": "2026-12-01T00:00:00"},
                     {"email": "x@example.test"},
                     {"email": "", "verified": "2026-12-01T00:00:00Z"}, {"verified": "2026-12-01T00:00:00Z"}):
            with self.subTest(dest=dest):
                plan = ca.plan_email_routing(self.WANT, [], [dest], None)
                self.assertIn("blocked", plan["report"])
                self.assertEqual(plan["create"], [])


    def test_pending_destination_does_not_block_verified_timestamp(self):
        plan = ca.plan_email_routing(self.WANT, [], self.DEST + [{"email": "pending@example.test", "verified": None}], None)
        self.assertEqual(len(plan["create"]), 5)
        self.assertEqual(plan["report"]["verified_destinations"], 1)


    def test_reviewed_plan_is_bound_to_authorized_mailbox_and_inventory(self):
        from unittest.mock import patch
        posted = []
        destinations = [dict(self.DEST[0])]
        rules = []
        catch_all = {"enabled": False}

        def fake(method, path, body=None):
            if method == "POST":
                posted.append(body)
                return {"success": True}
            if "/addresses?" in path:
                result = destinations
            elif "/rules?" in path:
                result = rules
            elif path.endswith("/catch_all"):
                result = catch_all
            else:
                result = {"enabled": True}
            return {"success": True, "result": result}

        with patch.object(ca, "call", fake):
            self.assertFalse(ca.apply_email_routing("zone", "acct", False)["ok"])
            plan = ca.apply_email_routing("zone", "acct", False, **self.BINDING)
            self.assertTrue(plan["ok"])
            digest = plan["plan_digest"]
            self.assertEqual(len(digest), 64)
            self.assertNotIn(self.DEST[0]["email"], json.dumps(plan))
            self.assertNotIn(self.BINDING["plan_key"], json.dumps(plan))
            self.assertEqual(posted, [])
            for supplied in ("", "f" * 64, "é" * 64):
                self.assertFalse(ca.apply_email_routing("zone", "acct", True,
                    reviewed_digest=supplied, **self.BINDING)["ok"])
            self.assertFalse(ca.apply_email_routing("zone", "acct", True,
                reviewed_digest=digest, **{**self.BINDING, "source_sha": "b" * 40})["ok"])
            destinations[0]["email"] = "swapped@example.test"
            self.assertFalse(ca.apply_email_routing("zone", "acct", True,
                reviewed_digest=digest, **self.BINDING)["ok"])
            self.assertFalse(ca.apply_email_routing("zone", "acct", True,
                reviewed_digest=digest, **{**self.BINDING,
                    "authorized_destination": "swapped@example.test"})["ok"])
            destinations[0]["email"] = self.DEST[0]["email"]
            rules.append(self.rule("support@aifreedomtrust.com"))
            self.assertFalse(ca.apply_email_routing("zone", "acct", True,
                reviewed_digest=digest, **self.BINDING)["ok"])
            rules.clear()
            catch_all["enabled"] = True
            self.assertFalse(ca.apply_email_routing("zone", "acct", True,
                reviewed_digest=digest, **self.BINDING)["ok"])
            catch_all["enabled"] = False
            self.assertEqual(posted, [])
            self.assertTrue(ca.apply_email_routing("zone", "acct", True,
                reviewed_digest=digest, **self.BINDING)["ok"])
            self.assertEqual(len(posted), 5)
