#!/usr/bin/env python3
"""Read-only acceptance probe for the planned Cloudflare Pages test host.

Run against a clean checkout of the exact expected deployment commit.
No Cloudflare API token, DNS changes, or deployment permissions are needed.
A pass proves HTTP/static-file parity, not browser or physical acceptance.
"""

import hashlib
import sys
from urllib.error import URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener

from public_pages import ROOT, page_url, public_pages

ORIGIN = "https://aifreedomtrust.pages.dev"
MAX_BYTES = 32 * 1024 * 1024
EXPECTED_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "sameorigin",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(),microphone=(),geolocation=()",
}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def fetch(url):
    opener = build_opener(NoRedirect())
    request = Request(url, headers={"Accept-Encoding": "identity", "Cache-Control": "no-cache"})
    with opener.open(request, timeout=15) as response:
        body = response.read(MAX_BYTES + 1)
        if len(body) > MAX_BYTES:
            raise ValueError("response exceeds acceptance size limit")
        return response.status, response.headers, body


def verify(url, expected, html, getter=fetch):
    status, headers, body = getter(url)
    failures = []
    if status != 200:
        failures.append(f"HTTP {status}")
    if html and headers.get("Content-Type", "").split(";")[0].strip().lower() != "text/html":
        failures.append("expected HTML content type")
    for name, value in EXPECTED_HEADERS.items():
        actual = headers.get(name, "").lower()
        if name == "Permissions-Policy":
            actual = "".join(actual.split())
        if actual != value:
            failures.append(f"missing or unexpected {name}")
    if hashlib.sha256(body).digest() != hashlib.sha256(expected).digest():
        failures.append("body differs from expected checkout (including any edge transformations)")
    return failures


def main():
    pages = public_pages(ROOT)
    if not pages or "index.html" not in pages:
        print("ERROR no public homepage in expected checkout")
        return 1
    targets = [(page_url(page, ORIGIN), page, True) for page in pages]
    targets += [(f"{ORIGIN}/{name}", name, False) for name in ("robots.txt", "sitemap.xml")]
    failed = 0
    for url, path, html in targets:
        try:
            failures = verify(url, (ROOT / path).read_bytes(), html)
        except (OSError, URLError, ValueError) as exc:
            failures = [str(exc)]
        failed += bool(failures)
        print(f"{'FAIL' if failures else 'PASS'} {path}" +
              (": " + "; ".join(failures) if failures else ""))
    print(f"{len(targets) - failed}/{len(targets)} HTTP/static checks passed; browser acceptance separate.")
    return int(bool(failed))


if __name__ == "__main__":
    sys.exit(main())
