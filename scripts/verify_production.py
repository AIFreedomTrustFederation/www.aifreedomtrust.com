#!/usr/bin/env python3
"""Verify that production serves exactly the release that was deployed.

Run after every production deploy (Cloudflare Pages deploy workflow) and on a
schedule (Production watch workflow). Standard library only, except the
optional browser pass, which needs Playwright.

What it checks, without relying on cache-busting query strings for the verdict:

1. Release: https://<host>/release.json names the expected commit.
2. Content: every canonical URL in the staged sitemap.xml, plus key assets and
   the www host, returns 200 and a body whose SHA-256 equals the staged file.
3. Freshness: when a canonical body differs, the same URL is fetched once with a
   unique query string. If that copy matches the release, the canonical copy is
   a stale cache: the URL is purged (targeted, when a Cloudflare token with
   cache-purge permission is available) and checked again. If both copies differ
   from the release in the same way, Cloudflare transformed the page at the edge
   (e.g. e-mail obfuscation); that is recorded, not treated as stale.
4. Headers: the cache policy in _headers (docs/cache-policy.md) and the security
   headers, including zone HSTS; http:// redirects to https://.
5. Browsers (--browser): desktop Chromium 1280x800 and an emulated Android phone
   load key pages with a visible h1, no script errors and no sideways scroll.
   On /living-universe they also wait (bounded) for the source-map summary and
   the Genesis correspondence cards and compare them with the staged projection
   and the Genesis Atlas manifest read at check time; failed source requests
   are recorded. An unreadable Atlas fails the check rather than passing it.

Evidence is written as JSON (schema aift.deploy-evidence/1). Exit 0 = pass.

Usage:
  python scripts/verify_production.py --site _site --expected-commit <sha> \
      [--base https://aifreedomtrust.com] [--www https://www.aifreedomtrust.com] \
      [--purge] [--browser] [--evidence evidence/production.json] [--wait 180] \
      [--preview]

A Cloudflare Pages preview uses --preview --www "" so it does not require
production-zone www/HSTS. Production verification keeps both checks.
Environment for --purge: CLOUDFLARE_API_TOKEN, CLOUDFLARE_ZONE_ID.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import hashlib
import http.client
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from pathlib import Path

SCHEMA = "aift.deploy-evidence/1"
UA = "AIFT-production-verifier/1 (+https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com)"
SECURITY_HEADERS = {
    "x-content-type-options": "nosniff",
    "x-frame-options": "SAMEORIGIN",
    "referrer-policy": "strict-origin-when-cross-origin",
    "permissions-policy": None,
    "strict-transport-security": None,
}
PREVIEW_MODE = False
IMAGE_SUFFIXES = (".png", ".jpg", ".jpeg", ".webp", ".svg", ".woff2")
KEY_ASSETS = ("styles.css", "home.css", "tree/tree.css", "site-bar.css", "fruit-atlas.js",
              "assets/aift-federation-hero.png", "assets/living-spectrum/icon.svg", "data/search-index.json",
              "assets/world/world.mjs", "assets/world/world.css", "home-tree.mjs", "assets/world/torus-field.mjs", "explorer/data/genesis.json", "explorer/data/corrections.json",
              "data/living-universe.json", "genesis-bridge.js")
BROWSER_PATHS = ("/", "/pages", "/tree/", "/works/", "/works/aift-os", "/library/", "/explore/",
                 "/living-universe", "/living-spectrum", "/explorer/")
# /living-universe renders from two sources: the same-origin projection (digest
# checked above) and the Genesis Living Atlas, fetched cross-origin by
# genesis-bridge.js. The browser pass checks the page against both.
LIVING_UNIVERSE = "/living-universe"
PROJECTION = "data/living-universe.json"
ATLAS_URL = "https://raw.githubusercontent.com/AIFreedomTrustFederation/AIFT-Genesis/main/manifests/living-atlas.manifest.json"
NODE_KINDS = ("root", "branch", "leaf", "fruit")  # order of the #stats cards


# ---------------------------------------------------------------- cache policy

def cache_class(path: str) -> str:
    """'immutable', 'image' or 'revalidate' — must agree with _headers."""
    if path.startswith("/assets/immutable/"):
        return "immutable"
    if path.lower().endswith(IMAGE_SUFFIXES):
        return "image"
    return "revalidate"


def directives(value: str | None) -> dict[str, str | None]:
    out: dict[str, str | None] = {}
    for part in (value or "").split(","):
        part = part.strip().lower()
        if not part:
            continue
        name, _, arg = part.partition("=")
        if name in out:  # a repeated directive means two _headers rules were joined
            out["__duplicate__"] = name
        out[name] = arg or None
    return out


def cache_problems(path: str, cache_control: str | None) -> list[str]:
    d = directives(cache_control)
    kind = cache_class(path)
    problems = []
    if not cache_control:
        return [f"{path}: no Cache-Control"]
    if "__duplicate__" in d:
        problems.append(f"{path}: Cache-Control repeats {d['__duplicate__']!r} ({cache_control})")
    max_age = int(d["max-age"]) if (d.get("max-age") or "").isdigit() else None
    if kind == "revalidate":
        if not ("no-cache" in d or "no-store" in d or (max_age == 0 and "must-revalidate" in d)):
            problems.append(f"{path}: must revalidate before reuse, got {cache_control!r}")
    elif kind == "image":
        if "immutable" in d or max_age is None or max_age > 86400:
            problems.append(f"{path}: non-versioned image should cache <= 1 day without immutable, got {cache_control!r}")
    elif kind == "immutable":
        if "immutable" not in d or (max_age or 0) < 31536000:
            problems.append(f"{path}: fingerprinted asset should be immutable for a year, got {cache_control!r}")
    return problems


# ---------------------------------------------------------------- HTTP

@dataclass
class Fetch:
    url: str
    status: int
    final_url: str
    headers: dict[str, str]
    sha256: str | None
    error: str | None = None
    body: bytes = field(default=b"", repr=False)
    edge_rewrites: list[str] = field(default_factory=list)


def fetch(url: str, *, follow: bool = True, timeout: float = 30) -> Fetch:
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *args, **kwargs):  # noqa: D401
            return None

    opener = urllib.request.build_opener() if follow else urllib.request.build_opener(NoRedirect)
    request = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Encoding": "identity"})
    for attempt in range(3):
        try:
            with opener.open(request, timeout=timeout) as response:
                raw = response.read()
                body, rewrites = normalize(raw)
                return Fetch(url, response.status, response.geturl(), {k.lower(): v for k, v in response.headers.items()},
                             hashlib.sha256(body).hexdigest(), body=raw, edge_rewrites=rewrites)
        except urllib.error.HTTPError as error:
            return Fetch(url, error.code, url, {k.lower(): v for k, v in (error.headers or {}).items()}, None)
        except (urllib.error.URLError, http.client.HTTPException, TimeoutError, ConnectionError) as error:
            if attempt == 2:
                return Fetch(url, 0, url, {}, None, str(error))
            time.sleep(2 * (attempt + 1))
    raise AssertionError("unreachable")


def busted(url: str) -> str:
    parts = urllib.parse.urlsplit(url)
    query = (parts.query + "&" if parts.query else "") + f"aift-verify={uuid.uuid4().hex[:12]}"
    return urllib.parse.urlunsplit(parts._replace(query=query))


# ---------------------------------------------------------------- edge rewrites

# Cloudflare features on this zone rewrite HTML at the edge. None of them means
# stale content, so they are undone before bodies are compared:
# - Bot Fight Mode JavaScript detections: an inline script with a per-request
#   ray id (window.__CF$cv$params), so two fetches of one page never match;
# - Web Analytics automatic setup: the beacon snippet;
# - E-mail obfuscation: addresses XOR-encoded into data-cfemail / #hex links.
_CF_JSD = re.compile(rb"<script>(?:(?!</script>).)*?__CF\$cv\$params(?:(?!</script>).)*?</script>", re.S)
_CF_RUM = re.compile(rb"<!-- Cloudflare Web Analytics -->.*?<!-- End Cloudflare Web Analytics -->"
                     rb"|<script[^>]*static\.cloudflareinsights\.com/beacon[^>]*></script>", re.S)
_CF_EMAIL_JS = re.compile(rb'<script data-cfasync="false" src="/cdn-cgi/scripts/[^"]+/cloudflare-static/email-decode\.min\.js"></script>')
_CF_EMAIL_SPAN = re.compile(rb'<(span|a) class="__cf_email__" (?:href="/cdn-cgi/l/email-protection" )?data-cfemail="([0-9a-f]+)">\[email(?:&#160;|\xc2\xa0| )protected\]</\1>')
_CF_EMAIL_HREF = re.compile(rb'/cdn-cgi/l/email-protection#([0-9a-f]+)')
# Agent-discovery metadata Cloudflare adds to <head> (<meta name="agent:...">).
_CF_AGENT_META = re.compile(rb'\s*<meta name="agent:[A-Za-z0-9_:-]+" content="[^"]*"\s*/?>')
_BETWEEN_TAGS = re.compile(rb">\s+<")


def equivalent(served: bytes, release: bytes) -> bool:
    """True when the only differences are Cloudflare agent meta tags and whitespace between tags."""
    a = _BETWEEN_TAGS.sub(b"><", _CF_AGENT_META.sub(b"", served))
    return a == _BETWEEN_TAGS.sub(b"><", release)


def _decode_cfemail(hexstr: bytes) -> bytes:
    data = bytes.fromhex(hexstr.decode())
    key = data[0]
    return bytes(b ^ key for b in data[1:])


def normalize(body: bytes) -> tuple[bytes, list[str]]:
    """Undo Cloudflare edge rewrites; return (body, names of rewrites found)."""
    found = []
    for name, pattern in (("bot-fight-js", _CF_JSD), ("web-analytics", _CF_RUM), ("email-decode-script", _CF_EMAIL_JS)):
        body, n = pattern.subn(b"", body)
        if n:
            found.append(name)
    body, n1 = _CF_EMAIL_SPAN.subn(lambda m: _decode_cfemail(m.group(2)), body)
    body, n2 = _CF_EMAIL_HREF.subn(lambda m: b"mailto:" + _decode_cfemail(m.group(1)), body)
    if n1 or n2:
        found.append("email-obfuscation")
    return body, found


# ---------------------------------------------------------------- site model

def canonical_paths(site: Path) -> list[str]:
    sitemap = (site / "sitemap.xml").read_text(encoding="utf-8")
    paths = [urllib.parse.urlsplit(loc).path or "/" for loc in re.findall(r"<loc>([^<]+)</loc>", sitemap)]
    return sorted(set(paths) | {"/sitemap.xml", "/robots.txt"} | {"/" + a for a in KEY_ASSETS if (site / a).is_file()})


def staged_file(site: Path, path: str) -> str | None:
    rel = path.lstrip("/")
    candidates = [rel] if rel and not rel.endswith("/") else []
    if rel.endswith("/") or not rel:
        candidates.append(rel + "index.html")
    else:
        candidates += [rel + ".html", rel + "/index.html"]
    for candidate in candidates:
        if (site / candidate).is_file():
            return candidate
    return None


# ---------------------------------------------------------------- purge

def purge(urls: list[str]) -> dict:
    token, zone = os.environ.get("CLOUDFLARE_API_TOKEN"), os.environ.get("CLOUDFLARE_ZONE_ID")
    if not token or not zone:
        return {"ok": False, "urls": urls, "reason": "CLOUDFLARE_API_TOKEN or CLOUDFLARE_ZONE_ID not set"}
    request = urllib.request.Request(
        f"https://api.cloudflare.com/client/v4/zones/{zone}/purge_cache",
        data=json.dumps({"files": urls[:30]}).encode(), method="POST",
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json", "User-Agent": UA})
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            body = json.loads(response.read() or b"{}")
            return {"ok": bool(body.get("success")), "urls": urls[:30], "errors": body.get("errors")}
    except urllib.error.HTTPError as error:
        detail = error.read().decode(errors="replace")[:300]
        return {"ok": False, "urls": urls[:30], "reason": f"HTTP {error.code}: {detail}"}
    except urllib.error.URLError as error:
        return {"ok": False, "urls": urls[:30], "reason": str(error)}


# ---------------------------------------------------------------- checks

@dataclass
class Result:
    url: str
    base: str
    path: str
    status: int
    verdict: str  # match | stale | transformed | mismatch | missing | error
    cache_control: str | None = None
    cf_cache_status: str | None = None
    edge_rewrites: list[str] = field(default_factory=list)
    problems: list[str] = field(default_factory=list)
    note: str | None = None


def check_url(base: str, path: str, site: Path, files: dict[str, str]) -> Result:
    url = base.rstrip("/") + path
    got = fetch(url)
    rel = staged_file(site, path)
    expected = files.get(rel) if rel else None
    result = Result(url, base, path, got.status, "match", got.headers.get("cache-control"), got.headers.get("cf-cache-status"), got.edge_rewrites)
    if got.error or got.status != 200:
        result.verdict = "error"
        result.problems.append(f"{url}: HTTP {got.status} {got.error or ''}".strip())
        return result
    result.problems += cache_problems(path, got.headers.get("cache-control"))
    login_entry = path in ("/login", "/login.html")
    if login_entry:
        if "no-store" not in directives(got.headers.get("cache-control")):
            result.problems.append(f"{url}: identity entry must not be cached")
        csp = got.headers.get("content-security-policy", "")
        for required in ("default-src 'none'", "form-action 'none'", "frame-ancestors 'none'"):
            if required not in csp:
                result.problems.append(f"{url}: identity CSP missing {required}")
    for name, value in SECURITY_HEADERS.items():
        if login_entry and name == "referrer-policy":
            value = "no-referrer"
        if login_entry and name == "x-frame-options":
            value = "DENY"
        if PREVIEW_MODE and name == "strict-transport-security":
            continue  # production-zone HSTS is not expected on a pages.dev preview
        have = got.headers.get(name)
        if have is None or (value is not None and have.strip() != value):
            result.problems.append(f"{url}: {name} is {have!r}")
    if expected is None:
        result.verdict = "missing"
        result.problems.append(f"{path}: not in the staged release")
    elif got.sha256 != expected and equivalent(normalize(got.body)[0], (site / rel).read_bytes()):
        result.edge_rewrites.append("agent-meta")  # identical apart from Cloudflare's agent metadata
    elif got.sha256 != expected:
        fresh = fetch(busted(url))
        if fresh.sha256 == expected:
            result.verdict = "stale"
        elif fresh.sha256 == got.sha256:
            result.verdict = "transformed"  # same edge rewrite on both copies; content is current
            mine = _BETWEEN_TAGS.sub(b"><", _CF_AGENT_META.sub(b"", normalize(got.body)[0]))
            staged = _BETWEEN_TAGS.sub(b"><", (site / rel).read_bytes())
            at = next((i for i, (x, y) in enumerate(zip(mine, staged)) if x != y), min(len(mine), len(staged)))
            result.note = (f"after removing known rewrites, first difference at byte {at}: "
                           f"served {mine[max(0, at - 40):at + 400]!r} release {staged[max(0, at - 40):at + 160]!r}")
        else:
            result.verdict = "mismatch"
            mine, _ = normalize(got.body)
            staged = (site / rel).read_bytes()
            at = next((i for i, (x, y) in enumerate(zip(mine, staged)) if x != y), min(len(mine), len(staged)))
            result.problems.append(
                f"{url}: body differs from release at byte {at} (served {len(mine)} B, release {len(staged)} B); "
                f"served {mine[max(0, at - 60):at + 100]!r} release {staged[max(0, at - 60):at + 100]!r}")
    return result


def check_release(base: str, commit: str, wait: int) -> dict:
    """Wait (up to `wait` s) for the canonical release.json to name `commit`."""
    url = base.rstrip("/") + "/release.json"
    deadline = time.time() + wait
    while True:
        got = fetch(url)
        try:
            served = json.loads(got.body).get("commit") if got.status == 200 else None
        except ValueError:  # e.g. an HTML fallback page
            served = None
        if served == commit or time.time() > deadline:
            return {"url": url, "status": got.status, "served_commit": served, "expected_commit": commit,
                    "ok": served == commit, "cache_control": got.headers.get("cache-control")}
        time.sleep(15)


def check_https_redirect(host_url: str) -> dict:
    http_url = "http://" + urllib.parse.urlsplit(host_url).netloc + "/"
    got = fetch(http_url, follow=False)
    location = got.headers.get("location", "")
    ok = got.status in (301, 302, 307, 308) and location.startswith("https://")
    return {"url": http_url, "status": got.status, "location": location, "ok": ok}


def check_www_redirect(www: str, base: str) -> dict:
    """www -> apex: 301 keeping path and query; /.well-known/ must not redirect (cloudflare/redirects.json)."""
    got = fetch(www.rstrip("/") + "/pages?x=1", follow=False)
    want = base.rstrip("/") + "/pages?x=1"
    well = fetch(www.rstrip("/") + "/.well-known/aift-check", follow=False)
    well_redirects_to_apex = well.status in (301, 302, 307, 308) and well.headers.get("location", "").startswith(base.rstrip("/"))
    return {"status": got.status, "location": got.headers.get("location"), "expected": want,
            "well_known_status": well.status, "ok": got.status == 301 and got.headers.get("location") == want and not well_redirects_to_apex}


def living_universe_expectations(site: Path, atlas_url: str = ATLAS_URL) -> dict:
    """What /living-universe should show, read from the sources at check time (no frozen counts)."""
    projection = json.loads((site / PROJECTION).read_text(encoding="utf-8"))
    expected: dict = {"stats": [sum(1 for n in projection.get("nodes", []) if n.get("kind") == k) for k in NODE_KINDS],
                      "atlas_url": atlas_url, "genesis_cards": None, "atlas_error": None}
    got = fetch(atlas_url)
    if got.error or got.status != 200:
        expected["atlas_error"] = f"HTTP {got.status} {got.error or ''}".strip()
        return expected
    try:
        atlas = json.loads(got.body)
        expected["genesis_cards"] = sum(1 for e in atlas["entities"] if e.get("visibility") == "public")
    except (ValueError, KeyError, TypeError, AttributeError) as error:
        expected["atlas_error"] = f"unreadable Atlas manifest: {error}"[:200]
    return expected


_LU_SETTLED = """() => {
  const status = (document.getElementById('status') || {}).textContent || '';
  const genesis = (document.querySelector('#genesis-bridge [role=status]') || {}).textContent || '';
  const stats = document.querySelectorAll('#stats .stat').length > 0 || /^Unable/.test(status.trim());
  return stats && genesis.trim() !== '' && !/^Loading/.test(genesis.trim());
}"""
_LU_OBSERVE = """() => ({
  stats: [...document.querySelectorAll('#stats .stat strong')].map(e => Number(e.textContent)),
  status: ((document.getElementById('status') || {}).textContent || '').trim().slice(0, 200),
  genesis_cards: document.querySelectorAll('#genesis-bridge .genesis-grid article.genesis-card').length,
  genesis_status: ((document.querySelector('#genesis-bridge [role=status]') || {}).textContent || '').trim().slice(0, 200),
})"""


def observe_living_universe(page, timeout_ms: int = 20000) -> dict:
    """Wait (bounded) for both data panels to settle, then read what they show."""
    settled = True
    try:
        page.wait_for_function(_LU_SETTLED, timeout=timeout_ms)
    except Exception:  # noqa: BLE001 - a panel that never settles is itself the finding
        settled = False
    return {"settled": settled, **page.evaluate(_LU_OBSERVE)}


def living_universe_problems(observed: dict, expected: dict, failed_requests: list[str]) -> list[str]:
    problems = []
    if not observed.get("settled"):
        problems.append("data panels did not finish loading within the time limit")
    if observed.get("stats") != expected["stats"]:
        problems.append(f"source-map summary shows {observed.get('stats')}, projection has {expected['stats']} "
                        f"({'/'.join(NODE_KINDS)}); status: {observed.get('status')!r}")
    if expected.get("atlas_error"):
        problems.append(f"Genesis Atlas unreadable by the verifier: {expected['atlas_error']}")
    elif observed.get("genesis_cards") != expected["genesis_cards"]:
        problems.append(f"Genesis correspondence shows {observed.get('genesis_cards')} cards, Atlas has "
                        f"{expected['genesis_cards']} public entities; status: {observed.get('genesis_status')!r}")
    for source in (PROJECTION, expected["atlas_url"]):
        problems += [f"source request failed: {f}" for f in failed_requests if source in f]
    return problems


def _watch_requests(page, failed: list[str]) -> None:
    page.on("requestfailed", lambda r: failed.append(f"{r.url} ({r.failure})"[:300]))
    page.on("response", lambda r: r.status >= 400 and failed.append(f"{r.url} (HTTP {r.status})"[:300]))


def browser_pass(base: str, out_dir: Path, living_universe: dict | None = None) -> list[dict]:
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        return [{"skipped": "playwright not installed"}]
    results = []
    out_dir.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        executable = os.environ.get("CHROME_PATH")
        browser = p.chromium.launch(**({"executable_path": executable} if executable else {}))
        profiles = {
            "desktop": {"viewport": {"width": 1280, "height": 800}},
            "android": {**p.devices["Pixel 7"]},
        }
        for profile, options in profiles.items():
            context = browser.new_context(**options)
            for path in BROWSER_PATHS:
                page = context.new_page()
                errors: list[str] = []
                failed: list[str] = []
                page.on("pageerror", lambda e, errors=errors: errors.append(str(e)[:200]))
                _watch_requests(page, failed)
                entry = {"profile": profile, "path": path}
                try:
                    response = page.goto(base.rstrip("/") + path, wait_until="load", timeout=45000)
                    page.wait_for_timeout(800)
                    if path == LIVING_UNIVERSE and living_universe:
                        entry["data"] = observe_living_universe(page)
                    entry.update(
                        status=response.status if response else 0,
                        h1=((page.locator("h1").first.text_content(timeout=5000) or "").strip()[:80] or None) if page.locator("h1").count() else None,
                        overflow_px=page.evaluate("document.documentElement.scrollWidth - innerWidth"),
                        page_errors=errors,
                    )
                    shot = out_dir / f"{profile}{path.replace('/', '_') or '_'}.png"
                    page.screenshot(path=str(shot))
                    entry["screenshot"] = shot.name
                except Exception as error:  # noqa: BLE001 - recorded as evidence
                    entry.update(status=0, error=str(error)[:200])
                entry["failed_requests"] = failed
                if path == LIVING_UNIVERSE and living_universe:
                    entry["data_problems"] = living_universe_problems(entry.get("data", {}), living_universe, failed)
                entry["ok"] = (entry.get("status") == 200 and bool(entry.get("h1")) and entry.get("overflow_px", 99) <= 1
                               and not entry.get("page_errors") and not entry.get("data_problems"))
                results.append(entry)
                page.close()
            context.close()
        browser.close()
    return results


# ---------------------------------------------------------------- main

def verify(args) -> dict:
    site: Path = args.site
    release = json.loads((site / "release.json").read_text(encoding="utf-8"))
    files = release["files"]
    commit = args.expected_commit or release["commit"]
    evidence: dict = {
        "schema": SCHEMA, "checked_at": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
        "expected_commit": commit, "base": args.base, "www": args.www,
        "release": check_release(args.base, commit, args.wait), "purges": [], "discrepancies": [],
    }
    if args.www:
        evidence["release_www"] = check_release(args.www, commit, min(args.wait, 120))
    paths = canonical_paths(site)
    targets = [(args.base, p) for p in paths] + ([(args.www, p) for p in ("/", "/pages", "/tree/", "/sitemap.xml")] if args.www else [])
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(lambda t: check_url(t[0], t[1], site, files), targets))

    if args.purge:
        # Harmless probe (release.json is never cached): proves the token can purge,
        # so a missing permission shows up before a stale page ever needs it.
        probe = purge([args.base.rstrip("/") + "/release.json"])
        evidence["purge_capability"] = {"ok": probe["ok"], "reason": probe.get("reason") or probe.get("errors")}
    stale = [r for r in results if r.verdict == "stale"]
    if stale and args.purge:
        evidence["purges"].append(purge([r.url for r in stale]))
        time.sleep(10)
        rechecked = {r.url: check_url(r.base, r.path, site, files) for r in stale}
        results = [rechecked.get(r.url, r) for r in results]

    evidence["https_redirect"] = [check_https_redirect(args.base)] + ([check_https_redirect(args.www)] if args.www else [])
    if args.www:
        evidence["www_redirect"] = check_www_redirect(args.www, args.base)
    if args.browser:
        # Browsers run against the same production deployment on its pages.dev
        # alias: the zone's Bot Fight Mode answers headless Chrome from CI with a
        # 403 challenge. Freshness of the custom domain is covered above.
        evidence["browser_base"] = args.browser_base or args.base
        if (site / PROJECTION).is_file():
            evidence["living_universe_expected"] = living_universe_expectations(site)
        evidence["browser"] = browser_pass(evidence["browser_base"], args.evidence.parent / "screenshots",
                                           evidence.get("living_universe_expected"))

    counts: dict[str, int] = {}
    for r in results:
        counts[r.verdict] = counts.get(r.verdict, 0) + 1
    evidence["counts"] = counts
    evidence["results"] = [asdict(r) for r in results]
    d = evidence["discrepancies"]
    if not evidence["release"]["ok"]:
        d.append(f"production serves commit {evidence['release']['served_commit']!r}, expected {commit!r}")
    if args.www and not evidence["release_www"]["ok"]:
        d.append(f"www serves commit {evidence['release_www']['served_commit']!r}")
    for r in results:
        if r.verdict in ("stale", "mismatch", "missing", "error"):
            d.append(f"{r.verdict}: {r.url}")
        d += r.problems
    d += [f"http redirect: {x}" for x in evidence["https_redirect"] if not x["ok"]]
    if "www_redirect" in evidence and not evidence["www_redirect"]["ok"]:
        d.append(f"www redirect: {evidence['www_redirect']}")
    d += [f"browser {b['profile']} {b['path']}: {b}" for b in evidence.get("browser", []) if not b.get("ok", True) and "skipped" not in b]
    evidence["verdict"] = "pass" if not d else "fail"
    return evidence


def summary_markdown(evidence: dict) -> str:
    rel = evidence["release"]
    lines = [f"### Deployment verification: **{evidence['verdict'].upper()}**", "",
             f"- Expected commit `{evidence['expected_commit'][:12]}`; served `{(rel['served_commit'] or 'none')[:12]}`",
             f"- URLs checked: {sum(evidence['counts'].values())} ({', '.join(f'{k} {v}' for k, v in sorted(evidence['counts'].items()))})",
             f"- Targeted purges: {len(evidence['purges'])}"]
    if "purge_capability" in evidence:
        cap = evidence["purge_capability"]
        lines.append("- Cache purge capability: " + ("available" if cap["ok"] else f"NOT available ({str(cap['reason'])[:160]})"))
    if "browser" in evidence:
        ok = sum(1 for b in evidence["browser"] if b.get("ok"))
        lines.append(f"- Browser checks (desktop + Android): {ok}/{len(evidence['browser'])} ok")
    bad_browser = [b for b in evidence.get("browser", []) if not b.get("ok", True) and "skipped" not in b]
    if bad_browser:
        lines += ["", "Browser failures:"] + [
            f"- {b['profile']} `{b['path']}`: status {b.get('status')}, h1 {b.get('h1')!r}, overflow {b.get('overflow_px')}px, "
            f"errors {b.get('page_errors') or b.get('error') or 'none'}"
            + (f", data {'; '.join(b['data_problems'])}" if b.get("data_problems") else "") for b in bad_browser]
    rewrites = sorted({w for r in evidence["results"] for w in r.get("edge_rewrites", [])})
    if rewrites:
        lines.append(f"- Cloudflare edge rewrites undone before comparing: {', '.join(rewrites)}")
    sample = next((r["note"] for r in evidence["results"] if r.get("note")), None)
    if sample:
        lines.append(f"- Remaining edge difference (sample): {sample[:900]}")
    if evidence["discrepancies"]:
        lines += ["", "Discrepancies:"] + [f"- {x}" for x in evidence["discrepancies"][:40]]
    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--site", type=Path, help="staged site with release.json (scripts/stamp_release.py)")
    parser.add_argument("--served-commit", action="store_true",
                        help="print the commit the origin serves (cache-busted release.json) and exit")
    parser.add_argument("--expected-commit")
    parser.add_argument("--base", default="https://aifreedomtrust.com")
    parser.add_argument("--www", default="https://www.aifreedomtrust.com")
    parser.add_argument("--purge", action="store_true", help="purge stale canonical URLs (targeted) and re-check")
    parser.add_argument("--browser", action="store_true", help="desktop + Android Playwright pass")
    parser.add_argument("--browser-base", default="https://aifreedomtrust.pages.dev",
                        help="origin for the browser pass (production pages.dev alias; same deployment)")
    parser.add_argument("--evidence", type=Path, default=Path("evidence/production.json"))
    parser.add_argument("--wait", type=int, default=180, help="seconds to wait for release.json to show the commit")
    parser.add_argument("--preview", action="store_true",
                        help="preview origin: skip production-zone www and HSTS checks")
    args = parser.parse_args(argv)
    if args.served_commit:
        got = fetch(busted(args.base.rstrip("/") + "/release.json"))
        try:
            print(json.loads(got.body).get("commit", "") if got.status == 200 else "")
        except ValueError:
            print("")
        return 0
    if not args.site:
        parser.error("--site is required")
    args.evidence.parent.mkdir(parents=True, exist_ok=True)
    global PREVIEW_MODE
    PREVIEW_MODE = args.preview
    evidence = verify(args)
    args.evidence.write_text(json.dumps(evidence, indent=1) + "\n", encoding="utf-8")
    summary = summary_markdown(evidence)
    print(summary)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as fh:
            fh.write(summary)
    return 0 if evidence["verdict"] == "pass" else 1


if __name__ == "__main__":
    sys.exit(main())
