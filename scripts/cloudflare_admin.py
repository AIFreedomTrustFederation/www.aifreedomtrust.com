#!/usr/bin/env python3
"""Allow-listed Cloudflare administrative operations, run only from the
`cloudflare-admin` GitHub environment (required reviewer: the operator).

Configuration is code: cloudflare/zone-settings.json, cloudflare/redirects.json and
cloudflare/cache-rules.json describe the desired state and are reviewed in git.

Operations (each writes JSON evidence; --mode plan shows the change, apply makes it):
  audit                Read-only snapshot + drift against the cloudflare/*.json files.
  token-status         Status and expiry of both tokens (no values); warns 30 days ahead.
  apply-zone-settings  Set zone settings that differ from cloudflare/zone-settings.json.
  apply-redirects      Replace Single Redirect rules with cloudflare/redirects.json.
  apply-cache-rules    Replace Cache Rules with cloudflare/cache-rules.json.
  apply-email-routing  Add missing forward rules from cloudflare/email-routing.json
                       (additive only; destination address never logged).
  purge-urls           Purge the given URLs (--urls, comma separated).
  purge-everything     Purge the whole zone cache (emergency).
  pages-rollback       Roll production back to a Pages deployment (--deployment ID).
  pages-retry-latest   Re-run the latest production Pages deployment.

Not offered: DNS record changes, WAF/firewall, Bot Fight Mode, API tokens. Those stay
manual decisions by the operator.

Environment: CLOUDFLARE_ADMIN_TOKEN, CLOUDFLARE_ZONE_ID, CLOUDFLARE_ACCOUNT_ID.
Usage: python scripts/cloudflare_admin.py OPERATION [--mode plan|apply] [--urls ...]
       [--deployment ID] [--evidence path]
"""

from __future__ import annotations

import argparse
import hashlib
import hmac
import json
import os
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

API = "https://api.cloudflare.com/client/v4"
ROOT = Path(__file__).resolve().parent.parent
PROJECT = "aifreedomtrust"
RULE_FIELDS = ("description", "expression", "action", "action_parameters", "enabled")
PHASES = {"apply-redirects": ("http_request_dynamic_redirect", "redirects.json"),
          "apply-cache-rules": ("http_request_cache_settings", "cache-rules.json")}


def desired(name: str) -> dict:
    data = json.loads((ROOT / "cloudflare" / name).read_text(encoding="utf-8"))
    return {k: v for k, v in data.items() if not k.startswith("_")}


EXPECTED = desired("zone-settings.json")


def call(method: str, path: str, body: dict | None = None, token: str | None = None):
    token = token or os.environ["CLOUDFLARE_ADMIN_TOKEN"]
    req = urllib.request.Request(API + path, method=method, data=json.dumps(body).encode() if body is not None else None,
                                 headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json",
                                          "User-Agent": "AIFT-cloudflare-admin/1"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        return {"success": False, "status": e.code, "errors": json.loads(e.read() or b"{}").get("errors")}


def audit(zone: str, account: str | None) -> dict:
    out: dict = {"settings": {}, "drift": []}
    for name in dict.fromkeys([*EXPECTED, "security_header", "development_mode"]):
        r = call("GET", f"/zones/{zone}/settings/{name}")
        out["settings"][name] = r.get("result", {}).get("value") if r.get("success") else {"error": r.get("errors")}
    for name, want in EXPECTED.items():
        if out["settings"].get(name) != want:
            out["drift"].append(f"{name} is {out['settings'].get(name)!r}, policy expects {want!r}")
    hsts = (out["settings"].get("security_header") or {}).get("strict_transport_security", {}) if isinstance(out["settings"].get("security_header"), dict) else {}
    if not hsts.get("enabled"):
        out["drift"].append("HSTS is not enabled at the zone")
    bot = call("GET", f"/zones/{zone}/bot_management")
    out["bot_management"] = {k: bot.get("result", {}).get(k) for k in ("fight_mode", "enable_js")} if bot.get("success") else {"error": bot.get("errors")}
    for op, (phase, file) in PHASES.items():
        current = current_rules(zone, phase)
        if current != [norm(r) for r in desired(file)["rules"]]:
            out["drift"].append(f"{phase} rules differ from cloudflare/{file} ({len(current)} live)")
        out[phase] = current
    dns = call("GET", f"/zones/{zone}/dns_records?per_page=100")
    out["dns"] = [[r["type"], r["name"], r["content"], r.get("proxied")] for r in dns.get("result", [])] if dns.get("success") else {"error": dns.get("errors")}
    if account:
        dep = call("GET", f"/accounts/{account}/pages/projects/aifreedomtrust/deployments?env=production&per_page=1")
        if dep.get("success") and dep.get("result"):
            d = dep["result"][0]
            out["pages_production"] = {"commit": d.get("deployment_trigger", {}).get("metadata", {}).get("commit_hash"),
                                       "created_on": d.get("created_on"), "stage": d.get("latest_stage", {}).get("status")}
    return out


def token_status(account: str | None, warn_days: int = 30) -> dict:
    """Status and expiry of both Cloudflare tokens (no values), flagging any expiring soon."""
    out = {"tokens": {}, "warnings": []}
    for label, var in (("admin", "CLOUDFLARE_ADMIN_TOKEN"), ("automation", "CLOUDFLARE_PURGE_TOKEN")):
        token = os.environ.get(var)
        if not token:
            out["tokens"][label] = {"present": False}
            out["warnings"].append(f"{var} is not available to this job")
            continue
        r = call("GET", f"/accounts/{account}/tokens/verify", token=token) if account else {"success": False}
        if not r.get("success"):
            r = call("GET", "/user/tokens/verify", token=token)
        res = r.get("result") or {}
        entry = {"present": True, "status": res.get("status"), "expires_on": res.get("expires_on")}
        if entry["status"] != "active":
            out["warnings"].append(f"{var} status is {entry['status']!r}")
        if entry["expires_on"]:
            left = (datetime.fromisoformat(entry["expires_on"].replace("Z", "+00:00")) - datetime.now(timezone.utc)).days
            entry["days_left"] = left
            if left <= warn_days:
                out["warnings"].append(f"{var} expires in {left} days ({entry['expires_on']}): rotate it")
        out["tokens"][label] = entry
    return out


def norm(rule: dict) -> dict:
    return {k: rule[k] for k in RULE_FIELDS if k in rule}


def current_rules(zone: str, phase: str) -> list[dict]:
    r = call("GET", f"/zones/{zone}/rulesets/phases/{phase}/entrypoint")
    return [norm(x) for x in (r.get("result") or {}).get("rules", []) or []] if r.get("success") else []


def apply_zone_settings(zone: str, apply: bool) -> dict:
    changes = []
    for name, want in EXPECTED.items():
        r = call("GET", f"/zones/{zone}/settings/{name}")
        have = (r.get("result") or {}).get("value")
        if have != want:
            entry = {"setting": name, "from": have, "to": want}
            if apply:
                w = call("PATCH", f"/zones/{zone}/settings/{name}", {"value": want})
                entry["ok"] = bool(w.get("success"))
                entry["errors"] = w.get("errors")
            changes.append(entry)
    return {"changes": changes, "ok": all(c.get("ok", True) for c in changes)}


def apply_rules(zone: str, op: str, apply: bool) -> dict:
    phase, file = PHASES[op]
    want = [norm(r) for r in desired(file)["rules"]]
    have = current_rules(zone, phase)
    result = {"phase": phase, "live": have, "desired": want, "changed": have != want}
    if apply and have != want:
        w = call("PUT", f"/zones/{zone}/rulesets/phases/{phase}/entrypoint", {"rules": want})
        result.update(ok=bool(w.get("success")), errors=w.get("errors"))
        result["after"] = current_rules(zone, phase)
    else:
        result["ok"] = True
    return result


def _mask(email: str) -> str:
    local, _, domain = (email or "").partition("@")
    return (local[:1] + "***@" + domain) if domain else "***"


def plan_email_routing(want: dict, rules: list[dict], destinations: list[dict], catch_all: dict | None) -> dict:
    """Pure planner. Returns the rules to create and a public-safe report.
    Never proposes changing or deleting an existing rule."""
    if want.get("forward_to") != "sole-verified-destination":
        raise ValueError("unsupported forward_to policy")
    # Cloudflare returns a timezone-aware verification timestamp or null.
    from datetime import datetime
    verified = []
    for d in destinations:
        if (not isinstance(d, dict) or "verified" not in d
                or not isinstance(d.get("email"), str) or not d["email"].strip()):
            return {"report": {"blocked": "invalid destination inventory", "addresses": {}, "to_create": []}, "create": []}
        stamp = d["verified"]
        if stamp is None:
            continue
        try:
            if not isinstance(stamp, str) or "T" not in stamp:
                raise ValueError("invalid timestamp")
            parsed = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
            if parsed.utcoffset() is None:
                raise ValueError("missing timezone")
        except ValueError:
            return {"report": {"blocked": "invalid destination inventory", "addresses": {}, "to_create": []}, "create": []}
        verified.append(d["email"])
    report = {"verified_destinations": len(verified), "addresses": {}, "to_create": [],
              "catch_all_enabled": bool((catch_all or {}).get("enabled"))}
    if len(verified) != 1:
        report["blocked"] = "need exactly one verified destination address"
        return {"report": report, "create": []}
    dest = verified[0]
    create = []
    for addr in want["addresses"]:
        addr = addr.lower()
        if not addr.endswith("@aifreedomtrust.com"):
            raise ValueError("address outside the zone: " + addr)
        match = [r for r in rules if any(m.get("type") == "literal" and m.get("field") == "to"
                                         and (m.get("value") or "").lower() == addr for m in r.get("matchers", []))]
        if not match:
            state = "missing"
            create.append({"name": f"AIFT public contact: {addr.split('@')[0]}", "enabled": True, "priority": 0,
                           "matchers": [{"type": "literal", "field": "to", "value": addr}],
                           "actions": [{"type": "forward", "value": [dest]}]})
        else:
            r = match[0]
            expected_matchers = [{"type": "literal", "field": "to", "value": addr}]
            expected_actions = [{"type": "forward", "value": [dest]}]
            state = ("ok" if len(match) == 1 and r.get("enabled") is True
                     and r.get("matchers") == expected_matchers
                     and r.get("actions") == expected_actions else "conflict-left-unchanged")
        report["addresses"][addr] = state
    report["to_create"] = [c["matchers"][0]["value"] for c in create]
    report["destination"] = "sole verified destination"
    return {"report": report, "create": create}


def apply_email_routing(zone: str, account: str | None, apply: bool, *,
                        authorized_destination: str = "", plan_key: str = "",
                        reviewed_digest: str = "", source_sha: str = "") -> dict:
    if not account:
        return {"ok": False, "error": "CLOUDFLARE_ACCOUNT_ID is not set"}
    rules = call("GET", f"/zones/{zone}/email/routing/rules?per_page=50")
    dests = call("GET", f"/accounts/{account}/email/routing/addresses?per_page=50")
    catch_all = call("GET", f"/zones/{zone}/email/routing/rules/catch_all")
    status = call("GET", f"/zones/{zone}/email/routing")
    reads = {"rules": rules, "destinations": dests, "catch_all": catch_all, "status": status}
    failed = [name for name, response in reads.items() if response.get("success") is not True]
    if failed:
        return {"ok": False, "error": "cannot read Email Routing", "failed_reads": failed}
    if not isinstance(status.get("result"), dict) or status["result"].get("enabled") is not True:
        return {"ok": False, "error": "Email Routing is not confirmed enabled"}
    if not isinstance(catch_all.get("result"), dict) or not isinstance(catch_all["result"].get("enabled"), bool):
        return {"ok": False, "error": "cannot confirm catch-all status"}
    if not isinstance(rules.get("result"), list) or not isinstance(dests.get("result"), list):
        return {"ok": False, "error": "invalid Email Routing inventory"}
    # Never plan writes from a potentially truncated inventory.
    for response in (rules, dests):
        info = response.get("result_info")
        if info is not None:
            if (not isinstance(info, dict)
                    or type(info.get("total_count")) is not int
                    or info["total_count"] != len(response["result"])
                    or info.get("page", 1) != 1
                    or info.get("total_pages", 1) != 1):
                return {"ok": False, "error": "incomplete Email Routing inventory"}
        elif len(response["result"]) >= 50:
            return {"ok": False, "error": "unconfirmed Email Routing inventory completeness"}
    want = desired("email-routing.json")
    plan = plan_email_routing(want, rules["result"], dests["result"], catch_all["result"])
    result = {**plan["report"], "routing_enabled": bool((status.get("result") or {}).get("enabled")), "planned": not apply}
    result["ok"] = "blocked" not in result and "conflict-left-unchanged" not in result["addresses"].values()
    if result["ok"]:
        # A verified mailbox is not necessarily authorized for confidential mail.
        # Never expose the mailbox, raw inventory, or key in a receipt.
        verified = [d["email"] for d in dests["result"] if d["verified"] is not None]
        if not authorized_destination or verified != [authorized_destination]:
            return {"ok": False, "error": "institutional destination not authorized"}
        if len(plan_key.encode("utf-8")) < 32 or len(source_sha) != 40 or any(
                c not in "0123456789abcdef" for c in source_sha):
            return {"ok": False, "error": "routing plan binding configuration missing or invalid"}
        # Bind the complete observed state, desired rules and exact source.
        # A keyed digest prevents offline guessing of confidential addresses.
        snapshot = {"version": 1, "zone": zone, "account": account, "source": source_sha,
                    "destination": authorized_destination, "want": want,
                    "rules": rules["result"], "destinations": dests["result"],
                    "catch_all": catch_all["result"], "status": status["result"],
                    "create": plan["create"]}
        payload = json.dumps(snapshot, sort_keys=True, separators=(",", ":"),
                             ensure_ascii=True, allow_nan=False).encode("utf-8")
        digest = hmac.new(plan_key.encode("utf-8"), payload, hashlib.sha256).hexdigest()
        if apply and (len(reviewed_digest) != 64 or any(
                c not in "0123456789abcdef" for c in reviewed_digest)
                or not hmac.compare_digest(digest, reviewed_digest)):
            return {"ok": False, "error": "reviewed routing plan does not match current state"}
        result["plan_digest"] = digest
    if apply and result["ok"]:
        created = []
        for body in plan["create"]:
            w = call("POST", f"/zones/{zone}/email/routing/rules", body)
            created.append({"address": body["matchers"][0]["value"], "ok": w.get("success") is True})
        result["created"] = created
        result["ok"] = all(c["ok"] for c in created)
    result["note"] = "Routing rules are not delivery evidence; record a real inbound test before advertising an address."
    return result


def main(argv=None) -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("operation", choices=["audit", "token-status", "apply-zone-settings", "apply-redirects", "apply-cache-rules",
                                         "apply-email-routing", "purge-urls", "purge-everything", "pages-rollback", "pages-retry-latest"])
    p.add_argument("--mode", choices=["plan", "apply"], default="plan")
    p.add_argument("--urls", default="")
    p.add_argument("--deployment", default="")
    p.add_argument("--evidence", type=Path, default=Path("evidence/cloudflare-admin.json"))
    a = p.parse_args(argv)
    if not os.environ.get("CLOUDFLARE_ADMIN_TOKEN"):
        print("::error::CLOUDFLARE_ADMIN_TOKEN is not set in the cloudflare-admin environment")
        return 1
    zone, account = os.environ["CLOUDFLARE_ZONE_ID"], os.environ.get("CLOUDFLARE_ACCOUNT_ID")
    ev = {"schema": "aift.cloudflare-admin/1", "operation": a.operation,
          "at": datetime.now(timezone.utc).replace(microsecond=0).isoformat(), "zone": zone}
    apply = a.mode == "apply"
    ev["mode"] = a.mode
    if a.operation == "audit":
        ev["result"] = audit(zone, account)
        ok = not ev["result"]["drift"]
    elif a.operation == "token-status":
        ev["result"] = token_status(account)
        ok = not ev["result"]["warnings"]
    elif a.operation == "apply-zone-settings":
        ev["result"] = apply_zone_settings(zone, apply)
        ok = ev["result"]["ok"]
    elif a.operation == "apply-email-routing":
        ev["result"] = apply_email_routing(
            zone, account, apply,
            authorized_destination=os.environ.get("AIFT_ROUTING_AUTHORIZED_DESTINATION", ""),
            plan_key=os.environ.get("AIFT_ROUTING_PLAN_KEY", ""),
            reviewed_digest=os.environ.get("AIFT_ROUTING_REVIEWED_DIGEST", ""),
            source_sha=os.environ.get("GITHUB_SHA", ""))
        ok = ev["result"]["ok"]
    elif a.operation in PHASES:
        ev["result"] = apply_rules(zone, a.operation, apply)
        ok = ev["result"]["ok"]
    elif a.operation in ("purge-urls", "purge-everything"):
        body = {"purge_everything": True} if a.operation == "purge-everything" else \
            {"files": [u.strip() for u in a.urls.split(",") if u.strip()][:30]}
        if a.operation == "purge-urls" and not body["files"]:
            print("::error::--urls is empty"); return 1
        ev["request"] = body
        r = call("POST", f"/zones/{zone}/purge_cache", body) if apply else {"success": True, "planned": True}
        ev["result"] = {"success": r.get("success"), "errors": r.get("errors"), "planned": not apply}
        ok = bool(r.get("success"))
    else:  # Pages
        if not account:
            print("::error::CLOUDFLARE_ACCOUNT_ID is not set"); return 1
        base = f"/accounts/{account}/pages/projects/{PROJECT}/deployments"
        if a.operation == "pages-rollback":
            if not a.deployment:
                print("::error::--deployment is required"); return 1
            target = call("GET", f"{base}/{a.deployment}")
            ev["target"] = {k: (target.get("result") or {}).get(k) for k in ("id", "environment", "created_on", "url")}
            path = f"{base}/{a.deployment}/rollback"
        else:
            latest = call("GET", f"{base}?env=production&per_page=1")
            dep = (latest.get("result") or [{}])[0]
            ev["target"] = {k: dep.get(k) for k in ("id", "created_on", "url")}
            path = f"{base}/{dep.get('id')}/retry"
        r = call("POST", path) if apply else {"success": True, "planned": True}
        ev["result"] = {"success": r.get("success"), "errors": r.get("errors"), "planned": not apply,
                        "new_deployment": (r.get("result") or {}).get("id") if isinstance(r.get("result"), dict) else None}
        ok = bool(r.get("success"))
    a.evidence.parent.mkdir(parents=True, exist_ok=True)
    a.evidence.write_text(json.dumps(ev, indent=1) + "\n", encoding="utf-8")
    summary = f"### Cloudflare admin: {a.operation} ({a.mode}) — {'OK' if ok else 'ATTENTION'}\n\n```json\n{json.dumps(ev['result'], indent=1)[:6000]}\n```\n"
    print(summary)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        Path(os.environ["GITHUB_STEP_SUMMARY"]).open("a", encoding="utf-8").write(summary)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
