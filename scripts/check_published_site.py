#!/usr/bin/env python3
"""Link, asset and publication checks for every public page.

Complements scripts/validate_static_site.py (which deeply gates five core
pages) by covering every public HTML page that Cloudflare Pages and GitHub
Pages publish:

* every local href/src/srcset/poster/data reference in public HTML resolves
  to a file inside the repository;
* every local url(...) / @import reference in referenced stylesheets resolves;
* no tracked file looks like an environment file, key, or credential store;
* no tracked text file contains a recognizable secret token;
* _headers defines the required security headers;
* sitemap.xml matches scripts/generate_sitemap.py output.
"""

import hashlib
import re
import subprocess
import sys
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parent))
from generate_sitemap import render_sitemap  # noqa: E402
from public_pages import ROOT, public_pages  # noqa: E402

REFERENCE_ATTRIBUTES = {"href", "src", "poster", "data"}
SRCSET_ATTRIBUTES = {"srcset", "imagesrcset"}
REQUIRED_HEADERS = {
    "x-content-type-options": "nosniff",
    "x-frame-options": "SAMEORIGIN",
    "referrer-policy": "strict-origin-when-cross-origin",
    "permissions-policy": None,
}
SENSITIVE_NAME_PATTERNS = (
    re.compile(r"(^|/)\.env(\..*)?$"),
    re.compile(r"(^|/)\.(npmrc|pypirc|netrc|dev\.vars)$"),
    re.compile(r"(^|/)id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$"),
    re.compile(r"\.(pem|key|p12|pfx|jks|keystore|kdbx|ovpn)$", re.I),
    re.compile(r"(^|/)(credentials|secrets?)(\.[a-z]+)?$", re.I),
    re.compile(r"(^|/)wrangler\.(toml|json|jsonc)$"),
)
# Exact, reviewed non-secret internal configuration. This exception is permitted
# only in the repository scan, never in a staged publication scan. Any byte
# change must receive a fresh review; all content checks still apply.
REVIEWED_INTERNAL_CONFIG = ".github/federation-verifier-candidate/wrangler.toml"
REVIEWED_INTERNAL_CONFIG_SHA256 = "e3810661d3b48c071663e5f965f8f7d1eaa4f587dbef092baad6582411639899"
# Every reviewed internal config, by exact path and exact sha256. The MCP
# gateway config (reviewed 2026-12-08, Grok Engineering) declares only the
# account id, worker name, two SQLite Durable Object classes, two plain vars
# (SOURCE_COMMIT placeholder, SOURCE_REPOSITORY) and observability; no secrets.
REVIEWED_INTERNAL_CONFIGS = {
    REVIEWED_INTERNAL_CONFIG: REVIEWED_INTERNAL_CONFIG_SHA256,
    ".github/federation-mcp-candidate/wrangler.toml": "e09c435f5d7dc57d1dd891028e0772d5876601fc43235dd6f3e9c10025e20387",
}
SECRET_CONTENT_PATTERNS = (
    ("private key block", re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----")),
    ("GitHub token", re.compile(r"\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b")),
    ("AWS access key", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("Slack token", re.compile(r"\bxox[abposr]-[A-Za-z0-9-]{10,}\b")),
    ("Google API key", re.compile(r"\bAIza[0-9A-Za-z_\-]{35}\b")),
    ("Stripe live key", re.compile(r"\b[sr]k_live_[0-9A-Za-z]{20,}\b")),
    (
        "assigned API token",
        re.compile(
            r"(?i)\b(?:CLOUDFLARE_API_TOKEN|CF_API_TOKEN|API_KEY|SECRET_KEY|ACCESS_TOKEN)\s*[:=]\s*['\"]?[A-Za-z0-9_\-]{24,}"
        ),
    ),
)
TEXT_SUFFIXES = {
    ".html", ".css", ".js", ".mjs", ".cjs", ".json", ".md", ".txt", ".xml",
    ".yml", ".yaml", ".py", ".sh", ".toml", ".svg", "",
}
CSS_URL = re.compile(r"""url\(\s*(['"]?)([^'")]+)\1\s*\)|@import\s+(['"])([^'"]+)\3""")


class ReferenceParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.references: list[tuple[str, str]] = []

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        if tag == "link" and (attributes.get("rel") or "").lower() in {"canonical", "alternate"}:
            return
        for name, value in attrs:
            if not value:
                continue
            if name in REFERENCE_ATTRIBUTES:
                self.references.append((f"{tag}[{name}]", value.strip()))
            elif name in SRCSET_ATTRIBUTES:
                for candidate in value.split(","):
                    url = candidate.strip().split(" ")[0]
                    if url:
                        self.references.append((f"{tag}[{name}]", url))


def resolve_local(root: Path, source: Path, reference: str) -> Path | None:
    """Return the local file a reference points at, or None for remote/non-file refs."""
    parsed = urlsplit(reference)
    if parsed.scheme or parsed.netloc or reference.startswith(("#", "//")):
        return None
    path = unquote(parsed.path)
    if not path:
        return None
    base = root if path.startswith("/") else source.parent
    target = (base / path.lstrip("/")).resolve()
    try:
        target.relative_to(root.resolve())
    except ValueError:
        raise ValueError(f"reference escapes the site root: {reference}")
    if target.is_dir():
        target = target / "index.html"
    elif not target.exists() and not target.suffix:
        # Cloudflare Pages and GitHub Pages serve /page from page.html.
        html = target.with_suffix(".html")
        if html.exists():
            target = html
    return target


def check_links(root: Path, pages: list[str]) -> tuple[list[str], int]:
    failures: list[str] = []
    stylesheets: set[Path] = set()
    checked = 0
    for page in pages:
        source = root / page
        parser = ReferenceParser()
        parser.feed(source.read_text(encoding="utf-8"))
        for where, reference in parser.references:
            if reference.lower().startswith(("javascript:", "data:", "mailto:", "tel:")):
                continue
            try:
                target = resolve_local(root, source, reference)
            except ValueError as error:
                failures.append(f"{page}: {where} {error}")
                continue
            if target is None:
                continue
            checked += 1
            if not target.is_file():
                failures.append(f"{page}: {where} missing local target: {reference}")
            elif target.suffix == ".css":
                stylesheets.add(target)
    for sheet in sorted(stylesheets):
        text = sheet.read_text(encoding="utf-8", errors="replace")
        for match in CSS_URL.finditer(text):
            reference = (match.group(2) or match.group(4) or "").strip()
            if not reference or reference.startswith(("data:", "#")):
                continue
            try:
                target = resolve_local(root, sheet, reference)
            except ValueError as error:
                failures.append(f"{sheet.relative_to(root)}: {error}")
                continue
            if target is None:
                continue
            checked += 1
            if not target.is_file():
                failures.append(f"{sheet.relative_to(root)}: missing CSS asset: {reference}")
    return failures, checked


def tracked_files(root: Path) -> list[str]:
    try:
        output = subprocess.run(
            ["git", "ls-files", "-z"], cwd=root, check=True, capture_output=True
        ).stdout.decode("utf-8")
        files = [name for name in output.split("\0") if name]
        if files:
            return files
    except (OSError, subprocess.CalledProcessError):
        pass
    return [
        str(path.relative_to(root))
        for path in root.rglob("*")
        if path.is_file() and ".git" not in path.relative_to(root).parts
    ]


def check_publication(
    root: Path, files: list[str], *, allow_reviewed_internal_config: bool = False
) -> list[str]:
    failures: list[str] = []
    for name in files:
        path = root / name
        reviewed = (
            allow_reviewed_internal_config
            and name in REVIEWED_INTERNAL_CONFIGS
            and path.is_file()
            and not path.is_symlink()
            and path.resolve() == root.resolve() / name
            and path.stat().st_size <= 4096
            and hashlib.sha256(path.read_bytes()).hexdigest() == REVIEWED_INTERNAL_CONFIGS[name]
        )
        for pattern in SENSITIVE_NAME_PATTERNS:
            if pattern.search(name) and not reviewed:
                failures.append(f"sensitive-looking file would be published: {name}")
                break
        if path.suffix.lower() not in TEXT_SUFFIXES or not path.is_file():
            continue
        if path.stat().st_size > 5_000_000:
            continue
        text = path.read_text(encoding="utf-8", errors="ignore")
        for label, pattern in SECRET_CONTENT_PATTERNS:
            if pattern.search(text):
                failures.append(f"{name}: possible {label} in a published file")
    return failures


def parse_headers(text: str) -> dict[str, dict[str, str]]:
    rules: dict[str, dict[str, str]] = {}
    current: str | None = None
    for raw in text.splitlines():
        if not raw.strip() or raw.lstrip().startswith("#"):
            continue
        if not raw[0].isspace():
            current = raw.strip()
            rules.setdefault(current, {})
        elif current is not None and ":" in raw:
            key, value = raw.strip().split(":", 1)
            rules[current][key.strip().lower()] = value.strip()
    return rules


def check_headers(root: Path) -> list[str]:
    path = root / "_headers"
    if not path.is_file():
        return ["_headers is missing"]
    rules = parse_headers(path.read_text(encoding="utf-8"))
    global_rule = rules.get("/*", {})
    failures = []
    for header, expected in REQUIRED_HEADERS.items():
        value = global_rule.get(header)
        if value is None:
            failures.append(f"_headers: /* is missing {header}")
        elif expected is not None and value != expected:
            failures.append(f"_headers: {header} must be {expected!r}, found {value!r}")
    if "strict-transport-security" in global_rule:
        failures.append("_headers: HSTS is managed at the Cloudflare zone; do not set it here")
    return failures


def check_sitemap(root: Path) -> list[str]:
    path = root / "sitemap.xml"
    current = path.read_text(encoding="utf-8") if path.is_file() else ""
    if current != render_sitemap(root):
        return ["sitemap.xml is stale; run: python scripts/generate_sitemap.py"]
    return []


# Pages that are link-checked but deliberately kept out of sitemap.xml
# (the AIFT-OS desktop preview is noindex until it is accepted).
LINK_CHECKED_UNLISTED = ("os/index.html", "gateway/index.html")


def main(root: Path = ROOT) -> int:
    pages = public_pages(root) + [p for p in LINK_CHECKED_UNLISTED if (root / p).is_file()]
    failures, checked = check_links(root, pages)
    failures += check_publication(
        root, tracked_files(root), allow_reviewed_internal_config=root.resolve() == ROOT.resolve()
    )
    failures += check_headers(root)
    failures += check_sitemap(root)
    if failures:
        for failure in failures:
            print(f"ERROR {failure}")
        print(f"Published-site check failed with {len(failures)} issue(s).")
        return 1
    print(
        f"Published-site check passed: {len(pages)} public pages, "
        f"{checked} local references, _headers and sitemap.xml current."
    )
    return 0


if __name__ == "__main__":
    import argparse

    cli = argparse.ArgumentParser(description="Check a site directory (default: repository root).")
    cli.add_argument("--root", type=Path, default=ROOT)
    raise SystemExit(main(cli.parse_args().root.resolve()))
