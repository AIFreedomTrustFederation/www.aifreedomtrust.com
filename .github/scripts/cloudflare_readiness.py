"""Read-only Cloudflare release acceptance; no API mutations."""
import http.client
import json
import os
import re
import socket
import ssl
import sys
import urllib.parse
import urllib.request
from datetime import datetime, timezone

DOMAIN = "aifreedomtrust.com"
WWW = "www." + DOMAIN
NS = {"dale.ns.cloudflare.com", "kayleigh.ns.cloudflare.com"}
FAIL = []
CTX = ssl.create_default_context()

def check(label, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'} {label}: {detail}", flush=True)
    if not ok:
        FAIL.append(label)

def guarded(label, fn):
    try:
        fn()
    except Exception as exc:
        # Do not print exception contents: API URLs and credentials stay private.
        check(label, False, type(exc).__name__)

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

OPENER = urllib.request.build_opener(NoRedirect)
def get_json(url, headers=None):
    req = urllib.request.Request(url, headers=headers or {}, method="GET")
    with OPENER.open(req, timeout=20) as response:
        return json.load(response)

def dns():
    for resolver in ("https://cloudflare-dns.com/dns-query", "https://dns.google/resolve"):
        def query(name, typ):
            data = get_json(resolver + "?" + urllib.parse.urlencode({"name": name, "type": typ}), {"Accept": "application/dns-json"})
            if data.get("Status") != 0:
                raise ValueError("DNS response failure")
            return data.get("Answer", [])
        label = urllib.parse.urlsplit(resolver).hostname
        names = {r["data"].rstrip(".").lower() for r in query(DOMAIN, "NS") if r["type"] == 2}
        check(label + " NS", names == NS, ", ".join(sorted(names)))
        for host in (DOMAIN, WWW):
            addresses = [r["data"] for t in ("A", "AAAA") for r in query(host,t) if r["type"] in (1,28)]
            check(label + " " + host, bool(addresses), ", ".join(addresses))

def probe(scheme, host, path):
    conn = (http.client.HTTPSConnection(host, timeout=15, context=CTX) if scheme == "https"
            else http.client.HTTPConnection(host, timeout=15))
    try:
        conn.request("GET", path, headers={"User-Agent": "AIFT-release-acceptance/1"})
        res = conn.getresponse()
        headers = {k.lower(): v for k,v in res.getheaders()}
        return res.status, headers
    finally:
        conn.close()

def public():
    for host in (DOMAIN, WWW):
        with socket.create_connection((host,443),timeout=15) as sock:
            with CTX.wrap_socket(sock,server_hostname=host) as tls:
                cert = tls.getpeercert()
                expiry = datetime.fromtimestamp(ssl.cert_time_to_seconds(cert["notAfter"]),timezone.utc)
                days = (expiry - datetime.now(timezone.utc)).days
                check("TLS " + host, days >= 14, f"verified chain and hostname; expires {expiry.isoformat()}")
        for scheme in ("http", "https"):
            for path in ("/", "/robots.txt?aift_probe=1",
                         "/.well-known/acme-challenge/randomstring",
                         "/.well-known/pki-validation/aift-probe.txt"):
                status, h = probe(scheme, host, path)
                label = f"{scheme}://{host}{path}"
                location = h.get("location", "")
                validation = path.startswith("/.well-known/")
                if validation:
                    # HTTP -> HTTPS on the SAME host is not a canonical-host redirect.
                    target = urllib.parse.urlsplit(urllib.parse.urljoin(label, location))
                    ok = status in (200,404) or (status in (301,302,307,308) and target.hostname == host and target.scheme == "https" and scheme == "http" and target.path == path)
                    check(label + " validation routing", ok, f"status={status}, target_host={target.hostname if location else '-'}")
                    if status == 200 and "text/html" in h.get("content-type",""):
                        print("NOTE: HTML response to dummy validation token; actual DCV is not proven.")
                elif host == WWW or scheme == "http":
                    check(label, status == 301 and location == "https://" + DOMAIN + path, f"status={status}")
                else:
                    check(label, status == 200, f"status={status}")
                    check(label + " nosniff", h.get("x-content-type-options","").lower() == "nosniff")
                if scheme == "https" and not validation:
                    hsts = h.get("strict-transport-security","").lower()
                    check(label + " HSTS", "max-age=15552000" in hsts and "includesubdomains" in hsts)

def cloudflare():
    token = os.environ.pop("CLOUDFLARE_API_TOKEN", "").strip()
    if not token or not re.fullmatch(r"[A-Za-z0-9_-]+", token):
        check("authenticated Cloudflare audit", False, "CLOUDFLARE_API_TOKEN missing or malformed; public checks still ran")
        return
    def api(path):
        obj = get_json("https://api.cloudflare.com/client/v4" + path, {"Authorization": "Bearer " + token, "Accept":"application/json"})
        if obj.get("success") is not True:
            raise ValueError("Cloudflare API rejected request")
        return obj["result"]
    zones = [z for z in api("/zones?name=" + DOMAIN) if z.get("name") == DOMAIN]
    check("exact zone found", len(zones) == 1)
    if len(zones) != 1:
        return
    z = zones[0]
    check("zone active", z.get("status") == "active", str(z.get("status")))
    check("zone nameservers", set(z.get("name_servers",[])) == NS)
    def rules():
        rs = api("/zones/" + z["id"] + "/rulesets/phases/http_request_dynamic_redirect/entrypoint")
        enabled = [r for r in rs.get("rules",[]) if r.get("enabled",True) and r.get("action") == "redirect"]
        print(f"Zone single-redirect ruleset accessible; enabled redirects={len(enabled)}. No rule contents printed.")
        check("single-redirect ruleset read", True)
    guarded("redirect configuration", rules)
    def pages():
        for host in (DOMAIN,WWW):
            d = api("/accounts/" + z["account"]["id"] + "/pages/projects/aifreedomtrust/domains/" + host)
            check("Pages " + host, d.get("status") == "active", str(d.get("status")))
    guarded("Pages domains", pages)

if __name__ == "__main__":
    for label, fn in (("DNS",dns),("public HTTP and TLS",public),("Cloudflare account",cloudflare)):
        guarded(label, fn)
    print(f"Final acceptance: {'FAIL' if FAIL else 'PASS'}; {len(FAIL)} failed checks.")
    sys.exit(bool(FAIL))
