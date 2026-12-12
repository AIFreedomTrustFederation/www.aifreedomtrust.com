#!/usr/bin/env python3
"""Read-only Cloudflare credential and Biozoe DNS health check; no DNS mutations."""
import argparse
import json
import os
from pathlib import Path
import re
import shlex
import stat
import sys
import urllib.error
import urllib.request

ZONE = "aifreedomtrust.com"
ZONE_ID = "04ad412885cc161452cc1110e0c7d400"
ACCOUNT_ID = "3f55422f6f8c7dd8b74c8d938597dade"
HOST = "biozoe." + ZONE
TARGET = "aifreedomtrustfederation.github.io"
API = "https://api.cloudflare.com/client/v4"
MAX_BYTES = 1024 * 1024


class Blocked(Exception):
    pass


def need(condition, message):
    if not condition:
        raise Blocked(message)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def token_value(ci=False):
    token = os.environ.get("CLOUDFLARE_DNS_READ_TOKEN" if ci else "CLOUDFLARE_API_TOKEN")
    if not token and not ci:
        path = Path.home() / ".config/aift/cloudflare.env"
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, "rb") as stream:
            info = os.fstat(stream.fileno())
            need(stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid()
                 and info.st_mode & 0o077 == 0 and 0 < info.st_size <= 4096,
                 "Credential file must be owner-private (mode 600).")
            raw = stream.read(4097)
        need(len(raw) <= 4096, "Credential file exceeds limit.")
        parts = shlex.split(raw.decode("ascii"))
        if parts and parts[0] == "export":
            parts = parts[1:]
        need(len(parts) == 1 and parts[0].startswith("CLOUDFLARE_API_TOKEN="),
             "Expected one Cloudflare token assignment; file is never executed.")
        token = parts[0].split("=", 1)[1]
    need(bool(token), "DNS read credential missing.")
    need(bool(re.fullmatch(r"[A-Za-z0-9_-]{20,512}", token))
         and not token.lower().startswith(("github_pat_", "ghp_", "gho_", "ghu_", "ghs_", "ghr_")),
         "Invalid Cloudflare credential format.")
    return token


def api_get(token, path):
    request = urllib.request.Request(API + path, method="GET", headers={
        "Authorization": "Bearer " + token, "Accept": "application/json",
        "User-Agent": "AIFT-DNS-health/1",
    })
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    try:
        with opener.open(request, timeout=20) as response:
            data = response.read(MAX_BYTES + 1)
    except urllib.error.HTTPError as error:
        with error:
            try:
                obj = json.loads(error.read(65536))
                codes = [e["code"] for e in obj.get("errors", []) if isinstance(e, dict)
                         and type(e.get("code")) is int][:10]
            except (ValueError, TypeError, AttributeError, OSError):
                codes = []
        raise Blocked(f"HTTP {error.code}; API error codes: {codes}") from None
    need(len(data) <= MAX_BYTES, "API response exceeds limit.")
    obj = json.loads(data)
    need(isinstance(obj, dict), "Unexpected API response.")
    if obj.get("success") is not True:
        errors = obj.get("errors", [])
        codes = [e["code"] for e in errors if isinstance(e, dict) and type(e.get("code")) is int][:10]
        raise Blocked(f"API error codes: {codes}")
    return obj.get("result")


def verify(get, token):
    endpoint = (f"/accounts/{ACCOUNT_ID}/tokens/verify" if token.startswith("cfat_")
                else "/user/tokens/verify")
    result = get(token, endpoint)
    need(isinstance(result, dict) and result.get("status") == "active", "Token is not active.")
    print("TOKEN_AUTHENTICATION: PASS")
    rows = get(token, "/zones?name=" + ZONE)
    need(isinstance(rows, list) and any(isinstance(r, dict) and r.get("name") == ZONE
         and r.get("id") == ZONE_ID and r.get("status") == "active" for r in rows),
         "Expected active zone not found; refusing to switch zone IDs.")
    print("ZONE_DISCOVERY: PASS")
    rows = get(token, f"/zones/{ZONE_ID}/dns_records?per_page=5")
    need(isinstance(rows, list), "Unexpected DNS list response.")
    print("DNS_READ_AUTHORIZATION: PASS")
    rows = get(token, f"/zones/{ZONE_ID}/dns_records?type=CNAME&name={HOST}")
    need(isinstance(rows, list) and len(rows) == 1 and isinstance(rows[0], dict)
         and rows[0].get("name") == HOST and rows[0].get("type") == "CNAME"
         and isinstance(rows[0].get("content"), str)
         and rows[0]["content"].rstrip(".").lower() == TARGET
         and rows[0].get("proxied") is False, "Biozoe CNAME missing or drifted.")
    print("BIOZOE_CNAME: PASS")
    print("DNS_WRITE_AUTHORIZATION: NOT_TESTED")
    print("Production DNS left untouched.")


def self_test():
    good = [{"name": HOST, "type": "CNAME", "content": TARGET + ".", "proxied": False}]
    paths = ["/user/tokens/verify", "/zones?name=" + ZONE,
             f"/zones/{ZONE_ID}/dns_records?per_page=5",
             f"/zones/{ZONE_ID}/dns_records?type=CNAME&name={HOST}"]
    values = [{"status": "active"}, [{"name": ZONE, "id": ZONE_ID, "status": "active"}], [], good]
    def run(responses, should_pass):
        iterator = iter(zip(paths, responses))
        def fake(_token, path):
            expected, value = next(iterator)
            if path != expected:
                raise AssertionError("Unexpected endpoint")
            if isinstance(value, Exception):
                raise value
            return value
        try:
            verify(fake, "fixture_only")
        except Blocked:
            if should_pass:
                raise
        else:
            if not should_pass:
                raise AssertionError("Expected failure")
    run(values, True)
    run([{"status": "disabled"}, *values[1:]], False)
    run([values[0], [{"name": ZONE, "id": "wrong", "status": "active"}], *values[2:]], False)
    run([*values[:2], Blocked("HTTP 403; API error codes: [10000]"), good], False)
    run([*values[:3], []], False)
    run([*values[:3], [{**good[0], "proxied": True}]], False)
    run([*values[:3], [{**good[0], "content": "wrong.example"}]], False)
    print("SELF_TEST: PASS (7 fixture cases; no network or credentials)")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ci", action="store_true", help="Use dedicated DNS read Actions secret only")
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    if args.self_test:
        self_test()
        return 0
    try:
        verify(api_get, token_value(args.ci))
        return 0
    except Blocked as error:
        print("FAIL: " + str(error), file=sys.stderr)
    except (OSError, ValueError, TypeError, AttributeError):
        print("FAIL: credential file, HTTPS request or JSON response invalid; details withheld.",
              file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
