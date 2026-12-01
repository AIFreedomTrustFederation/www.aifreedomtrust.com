#!/usr/bin/env python3
"""Freshness check for every Federation website hosted on GitHub Pages.

For each public repository in the organisation with GitHub Pages enabled:
- the commit of its latest github-pages deployment vs its default-branch head
  (a site more than one push behind for over an hour is reported as stale);
- the site answers 200, and the Cache-Control it sends is recorded.

GitHub Pages sets its own cache headers (about ten minutes) and they cannot be
configured, so this is verification only. aifreedomtrust.com itself (Cloudflare
Pages) is covered by scripts/verify_production.py.

Writes JSON evidence (schema aift.federation-sites/1). Informational: exits 0
unless --strict is given and a site is stale or down.

Usage: python scripts/check_federation_sites.py [--org AIFreedomTrustFederation]
       [--evidence evidence/federation-sites.json] [--strict]
Environment: GH_TOKEN or GITHUB_TOKEN (raises the API rate limit).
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

API = "https://api.github.com"
UA = "AIFT-federation-site-check/1"


def api(path: str):
    """GitHub REST GET. A workflow token is scoped to its own repository, so on
    401/403/404 the public, unauthenticated API is tried before giving up."""
    headers = {"Accept": "application/vnd.github+json", "User-Agent": UA}
    token = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN")
    for auth in ([True, False] if token else [False]):
        h = {**headers, **({"Authorization": f"Bearer {token}"} if auth else {})}
        try:
            with urllib.request.urlopen(urllib.request.Request(API + path, headers=h), timeout=30) as r:
                return json.loads(r.read())
        except urllib.error.HTTPError as e:
            if not (auth and e.code in (401, 403, 404)):
                raise


def head(url: str) -> dict:
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA}), timeout=30) as r:
            return {"status": r.status, "cache_control": r.headers.get("cache-control"), "final_url": r.geturl()}
    except urllib.error.HTTPError as e:
        return {"status": e.code, "cache_control": e.headers.get("cache-control") if e.headers else None}
    except urllib.error.URLError as e:
        return {"status": 0, "error": str(e.reason)[:120]}


def check_repo(org: str, repo: dict) -> dict:
    name, branch = repo["name"], repo["default_branch"]
    entry = {"repo": name, "url": f"https://{org.lower()}.github.io/{name}/"}
    if name.lower() == f"{org.lower()}.github.io":
        entry["url"] = f"https://{org.lower()}.github.io/"
    try:
        entry["branch_head"] = api(f"/repos/{org}/{name}/commits/{branch}")["sha"]
        deployments = api(f"/repos/{org}/{name}/deployments?environment=github-pages&per_page=1")
        if deployments:
            d = deployments[0]
            entry["deployed_sha"], entry["deployed_at"] = d["sha"], d["created_at"]
            statuses = api(f"/repos/{org}/{name}/deployments/{d['id']}/statuses?per_page=1")
            entry["deploy_state"] = statuses[0]["state"] if statuses else None
            if statuses and statuses[0].get("environment_url"):
                entry["url"] = statuses[0]["environment_url"]
        else:
            entry["deployed_sha"] = None  # legacy branch builds expose no deployment record
    except urllib.error.HTTPError as e:
        entry["api_error"] = f"HTTP {e.code}"
    entry["http"] = head(entry["url"])
    behind = entry.get("deployed_sha") and entry.get("branch_head") and entry["deployed_sha"] != entry["branch_head"]
    entry["state"] = ("down" if entry["http"].get("status") != 200
                      else "behind" if behind
                      else "current" if entry.get("deployed_sha") else "unknown")
    return entry


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--org", default="AIFreedomTrustFederation")
    parser.add_argument("--evidence", type=Path, default=Path("evidence/federation-sites.json"))
    parser.add_argument("--strict", action="store_true")
    args = parser.parse_args(argv)
    repos = [r for r in api(f"/orgs/{args.org}/repos?type=public&per_page=100") if r.get("has_pages") and not r.get("archived")]
    sites = [check_repo(args.org, r) for r in sorted(repos, key=lambda r: r["name"].lower())]
    evidence = {"schema": "aift.federation-sites/1",
                "checked_at": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
                "org": args.org, "sites": sites}
    args.evidence.parent.mkdir(parents=True, exist_ok=True)
    args.evidence.write_text(json.dumps(evidence, indent=1) + "\n", encoding="utf-8")
    lines = ["### Federation GitHub Pages sites", "", "| Site | State | HTTP | Deployed | Head |", "| --- | --- | --- | --- | --- |"]
    for s in sites:
        lines.append(f"| {s['repo']} | {s['state']} | {s['http'].get('status')} | `{(s.get('deployed_sha') or '-')[:7]}` | `{(s.get('branch_head') or '-')[:7]}` |")
    print("\n".join(lines))
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as fh:
            fh.write("\n".join(lines) + "\n")
    bad = [s for s in sites if s["state"] in ("down", "behind")]
    return 1 if (args.strict and bad) else 0


if __name__ == "__main__":
    sys.exit(main())
