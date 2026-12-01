#!/usr/bin/env python3
"""Allow-listed Cloudflare administrative operations, run only from the
`cloudflare-admin` GitHub environment (required reviewer: the operator).

Operations:
  audit            Read-only snapshot of the zone's security, cache and Pages state
                   (no secrets) -> evidence JSON. Flags drift from docs/cache-policy.md.
  purge-everything Purge the whole zone cache (emergency use; routine purges are
                   targeted and run without approval via CLOUDFLARE_PURGE_TOKEN).

Anything else (DNS, SSL/TLS, HSTS, WAF, Bot Fight Mode, tokens) is deliberately not
offered: those changes stay manual decisions by the operator.

Environment: CLOUDFLARE_ADMIN_TOKEN, CLOUDFLARE_ZONE_ID, CLOUDFLARE_ACCOUNT_ID (optional).
Usage: python scripts/cloudflare_admin.py audit|purge-everything [--evidence path]
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

API = "https://api.cloudflare.com/client/v4"
EXPECTED = {"browser_cache_ttl": 0, "always_use_https": "on", "ssl": "strict", "min_tls_version": "1.2"}


def call(method: str, path: str, body: dict | None = None):
    token = os.environ["CLOUDFLARE_ADMIN_TOKEN"]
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
    for name in ("browser_cache_ttl", "always_use_https", "ssl", "min_tls_version", "security_header",
                 "cache_level", "email_obfuscation", "brotli", "http3", "development_mode"):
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
    rules = call("GET", f"/zones/{zone}/rulesets/phases/http_request_cache_settings/entrypoint")
    out["cache_rules"] = len(rules.get("result", {}).get("rules", []) or []) if rules.get("success") else 0
    dns = call("GET", f"/zones/{zone}/dns_records?per_page=100")
    out["dns"] = [[r["type"], r["name"], r["content"], r.get("proxied")] for r in dns.get("result", [])] if dns.get("success") else {"error": dns.get("errors")}
    if account:
        dep = call("GET", f"/accounts/{account}/pages/projects/aifreedomtrust/deployments?env=production&per_page=1")
        if dep.get("success") and dep.get("result"):
            d = dep["result"][0]
            out["pages_production"] = {"commit": d.get("deployment_trigger", {}).get("metadata", {}).get("commit_hash"),
                                       "created_on": d.get("created_on"), "stage": d.get("latest_stage", {}).get("status")}
    return out


def main(argv=None) -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("operation", choices=["audit", "purge-everything"])
    p.add_argument("--evidence", type=Path, default=Path("evidence/cloudflare-admin.json"))
    a = p.parse_args(argv)
    if not os.environ.get("CLOUDFLARE_ADMIN_TOKEN"):
        print("::error::CLOUDFLARE_ADMIN_TOKEN is not set in the cloudflare-admin environment")
        return 1
    zone, account = os.environ["CLOUDFLARE_ZONE_ID"], os.environ.get("CLOUDFLARE_ACCOUNT_ID")
    ev = {"schema": "aift.cloudflare-admin/1", "operation": a.operation,
          "at": datetime.now(timezone.utc).replace(microsecond=0).isoformat(), "zone": zone}
    if a.operation == "audit":
        ev["result"] = audit(zone, account)
        ok = not ev["result"]["drift"]
    else:
        r = call("POST", f"/zones/{zone}/purge_cache", {"purge_everything": True})
        ev["result"] = {"success": r.get("success"), "errors": r.get("errors")}
        ok = bool(r.get("success"))
    a.evidence.parent.mkdir(parents=True, exist_ok=True)
    a.evidence.write_text(json.dumps(ev, indent=1) + "\n", encoding="utf-8")
    summary = f"### Cloudflare admin: {a.operation} — {'OK' if ok else 'ATTENTION'}\n\n```json\n{json.dumps(ev['result'], indent=1)[:6000]}\n```\n"
    print(summary)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        Path(os.environ["GITHUB_STEP_SUMMARY"]).open("a", encoding="utf-8").write(summary)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
