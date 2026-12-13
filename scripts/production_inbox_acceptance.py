#!/usr/bin/env python3
"""Production inbox acceptance for the Federation MCP gateway (API + browser).

This runner is deliberately separate from the local test capture. It starts (or
attaches to) a real-IMAP reader, allocates dedicated verified test addresses,
runs the full API acceptance and the Playwright browser acceptance against the
deployed gateway, requires both to pass, purges the test mail and accounts, and
writes sanitized evidence. It never points production at a test capture.

Usage:
  python3 scripts/production_inbox_acceptance.py \
    --base https://booksmith.aifreedomtrust.com \
    --expect-commit <40-hex> \
    --address-env FIAM_ACCEPTANCE_ADDRESSES \
    --imap-host mail.example.test --imap-port 993 --imap-user acceptance \
    --imap-password-env FIAM_INBOX_IMAP_PASSWORD \
    --out-dir "$RUNNER_TEMP/production-inbox"

The production path requires --mode imap and an adapter whose /health reports
mode "imap". The local ingest seam is available only with --allow-local and a
loopback base URL, for plumbing tests; it is not production delivery.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
API_SCRIPT = ROOT / "scripts" / "mcp_acceptance.py"
BROWSER_E2E = ROOT / ".github" / "federation-mcp-candidate" / "e2e" / "web.e2e.mjs"
ADAPTER = ROOT / "scripts" / "real_inbox_adapter.py"
USER_AGENT = "aift-production-inbox-acceptance/1.0 (+https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com)"
LOCAL_BASE_RE = re.compile(r"^https?://(?:127\.0\.0\.1|localhost)(?::\d+)?(?:/|$)", re.I)
LINK_RE = re.compile(r"#(?:verify-email|reset-password|confirm-email)=([A-Za-z0-9._~%-]+)")
BEARER_RE = re.compile(r"(?i)\bbearer\s+([A-Za-z0-9._~+/-]{8,})=*")
PASSWORD_RE = re.compile(r'(?i)("(?:password|currentPassword|newPassword|confirmation|token|recoveryKey)"\s*:\s*")[^"]*(")')
EMAIL_TOKEN_RE = re.compile(r"\S+")


def sha256_text(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def address_digest(value: str) -> str:
    return sha256_text(value.strip().lower())[:16]


def normalize_address(value: str) -> str:
    return value.strip().lower()


def valid_address(value: str) -> bool:
    address = normalize_address(value)
    if not address or len(address) > 254 or any(ch.isspace() for ch in address):
        return False
    local, sep, domain = address.partition("@")
    labels = domain.split(".")
    return bool(sep and local and "@" not in domain and len(labels) >= 2 and all(labels))


def sanitize(text: str) -> str:
    """Redact links, bearer tokens, passwords and addresses for public evidence."""
    text = LINK_RE.sub("#<redacted>", text)
    text = BEARER_RE.sub(r"Bearer [redacted]", text)
    text = PASSWORD_RE.sub(r'\1[redacted]\2', text)
    # Redact whole non-whitespace tokens containing @, including malformed addresses.
    text = EMAIL_TOKEN_RE.sub(lambda match: "[redacted-email]" if "@" in match.group() else match.group(), text)
    return text


def loopback_adapter_url(url: str) -> bool:
    try:
        parsed = urlsplit(url)
        return (parsed.scheme == "http" and parsed.hostname == "127.0.0.1"
                and parsed.username is None and parsed.password is None
                and parsed.port is not None and 1 <= parsed.port <= 65535
                and not parsed.query and not parsed.fragment
                and parsed.netloc == f"127.0.0.1:{parsed.port}")
    except ValueError:
        return False


class RefuseRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise RuntimeError("inbox adapter redirect refused")


def adapter_scope_verified(health: Any, addresses: list[str]) -> bool:
    return (isinstance(health, dict)
            and type(health.get("addressCount")) is int
            and health["addressCount"] == len(addresses)
            and health.get("addressDigests") == sorted({address_digest(a) for a in addresses}))


def http_json(url: str, token: str | None = None, timeout: float = 5.0, method: str = "GET") -> tuple[int, Any]:
    request = urllib.request.Request(url, method=method, headers={"user-agent": USER_AGENT, "accept": "application/json"})
    if token:
        if not loopback_adapter_url(url):
            raise RuntimeError("inbox bearer requires a canonical loopback endpoint")
        request.add_header("authorization", f"Bearer {token}")
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), RefuseRedirect())
        open_request = opener.open
    else:
        open_request = urllib.request.urlopen
    try:
        with open_request(request, timeout=timeout) as response:
            raw = response.read().decode("utf-8", "replace")
            return response.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", "replace")
        try:
            return exc.code, json.loads(raw) if raw else None
        except json.JSONDecodeError:
            return exc.code, {"raw": raw[:200]}


def free_port() -> int:
    import socket
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def wait_health(base: str, token: str, timeout: float = 10.0) -> dict[str, Any]:
    deadline = time.time() + timeout
    last: Any = None
    while time.time() < deadline:
        try:
            status, body = http_json(base + "/health", token)
            if status == 200 and isinstance(body, dict) and body.get("status") == "ok":
                return body
            last = body
        except Exception:  # noqa: BLE001 - server may still be starting
            last = None
        time.sleep(0.25)
    raise RuntimeError(f"inbox adapter did not become healthy: {last!r}")


def start_adapter(args: argparse.Namespace, log_path: Path) -> tuple[subprocess.Popen[str], str, str]:
    """Start the adapter and return (process, base_url, token).

    The command line is not logged: it contains the ephemeral bearer token and
    the test addresses. Credentials are passed through the environment by the
    adapter itself.
    """
    port = args.port if args.port is not None else free_port()
    adapter_mode = "imap" if (args.mode == "real" or args.imap_host) else "ingest"
    cmd = [
        sys.executable, str(ADAPTER),
        "--mode", adapter_mode,
    ]
    for address in args.addresses:
        cmd.extend(["--address", address])
    cmd += [
        "--token", args.inbox_token,
        "--host", "127.0.0.1",
        "--port", str(port),
        "--poll-seconds", str(args.poll_seconds),
    ]
    if args.allow_local:
        cmd.append("--allow-local")
    if adapter_mode == "imap":
        cmd += ["--imap-host", args.imap_host, "--imap-port", str(args.imap_port),
                "--imap-user", args.imap_user, "--imap-password-env", args.imap_password_env,
                "--imap-mailbox", args.imap_mailbox]
        if args.imap_insecure:
            cmd.append("--imap-insecure")
    # File-backed output avoids blocking readline and pipe backpressure.
    with log_path.open("w", encoding="utf-8") as log:
        process = subprocess.Popen(cmd, stdout=log, stderr=subprocess.STDOUT, text=True)
    try:
        ready = wait_adapter_ready(process, log_path, port, timeout=20)
        return process, ready, args.inbox_token
    except BaseException:
        stop_adapter(process)
        raise


def wait_adapter_ready(process: subprocess.Popen[str], log_path: Path, port: int, timeout: float) -> str:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        with log_path.open("rb") as log:
            data = log.read(65537)
        if len(data) > 65536:
            raise RuntimeError("inbox adapter startup output exceeds limit")
        for line in data.splitlines(keepends=True):
            if not line.endswith(b"\n") or not line.startswith(b"READY "):
                continue
            match = re.fullmatch(rb"READY http://127\.0\.0\.1:([0-9]{1,5})\r?\n", line)
            if not match:
                raise RuntimeError("invalid inbox adapter READY endpoint")
            actual = int(match.group(1))
            if not 1 <= actual <= 65535 or (port != 0 and port != actual):
                raise RuntimeError("inbox adapter READY port mismatch")
            if process.poll() is not None:
                raise RuntimeError("inbox adapter exited during startup")
            return f"http://127.0.0.1:{actual}"
        if process.poll() is not None:
            raise RuntimeError("inbox adapter exited before READY")
        time.sleep(0.05)
    raise RuntimeError("inbox adapter did not print READY before deadline")


def stop_adapter(process: subprocess.Popen[str] | None, log_path: Path | None = None) -> None:
    if process is None:
        return
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=8)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=5)


def purge_verified(status: int, body: Any) -> bool:
    return (status == 200 and isinstance(body, dict)
            and type(body.get("purged")) is int and body["purged"] >= 0
            and type(body.get("remaining")) is int and body["remaining"] == 0
            and body.get("errors") == [])


def run_command(command: list[str], cwd: Path | None, env: dict[str, str], timeout: float, log_path: Path) -> subprocess.CompletedProcess[str]:
    try:
        result = subprocess.run(command, cwd=str(cwd) if cwd else None, env=env,
                                capture_output=True, text=True, timeout=timeout)
    except subprocess.TimeoutExpired as exc:
        stdout = exc.stdout or ""
        stderr = exc.stderr or ""
        if isinstance(stdout, bytes):
            stdout = stdout.decode("utf-8", "replace")
        if isinstance(stderr, bytes):
            stderr = stderr.decode("utf-8", "replace")
        log_path.write_text(sanitize(stdout + "\n" + stderr), encoding="utf-8")
        raise RuntimeError(f"command timed out after {timeout}s: {' '.join(command[:3])}")
    log_path.write_text(sanitize((result.stdout or "") + "\n" + (result.stderr or "")), encoding="utf-8")
    return result


def parse_counts(output: str) -> tuple[int, int, int]:
    """Return (passed, failed, total) from the scripts' JSON summary line."""
    passed = failed = total = 0
    for line in reversed(output.splitlines()):
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            payload = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(payload, dict) and "passed" in payload and "failed" in payload and "total" in payload:
            return int(payload["passed"]), int(payload["failed"]), int(payload["total"])
    # Fallback: count PASS/FAIL lines.
    passed = len(re.findall(r"^\[PASS\]", output, re.M))
    failed = len(re.findall(r"^\[FAIL\]", output, re.M))
    return passed, failed, passed + failed


def cleanup_verified(api_log: str, browser_log: str) -> bool:
    """Require the scripts' own cleanup checks, not just a zero exit code."""
    required_api = [
        "[PASS] B deletes their account (password confirmed)",
        "[PASS] A deletes their account (cleanup)",
    ]
    required_browser = re.compile(r"^\[PASS\] cleanup: .* deleted", re.M)
    if not all(item in api_log for item in required_api):
        return False
    if len(required_browser.findall(browser_log)) < 2:
        return False
    return True


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", required=True, help="deployed gateway base URL")
    parser.add_argument("--expect-commit", required=True, help="40-hex commit the gateway must report")
    parser.add_argument("--address-pool", default=os.environ.get("FIAM_ACCEPTANCE_ADDRESSES", ""),
                        help="comma-separated dedicated verified test addresses (at least 6)")
    parser.add_argument("--address-env", default="FIAM_ACCEPTANCE_ADDRESSES",
                        help="environment variable holding the address pool when --address-pool is empty")
    parser.add_argument("--out-dir", default="production-inbox-evidence", help="directory for run.json and sanitized logs")
    parser.add_argument("--mode", choices=("real", "local"), default="real")
    parser.add_argument("--allow-local", action="store_true",
                        help="permit the ingest test seam and example.test addresses on a loopback base")
    parser.add_argument("--imap-host", default="")
    parser.add_argument("--imap-port", type=int, default=993)
    parser.add_argument("--imap-user", default="")
    parser.add_argument("--imap-password-env", default="FIAM_INBOX_IMAP_PASSWORD")
    parser.add_argument("--imap-mailbox", default="INBOX")
    parser.add_argument("--imap-insecure", action="store_true", help="local mock/self-signed only")
    parser.add_argument("--poll-seconds", type=float, default=2.0)
    parser.add_argument("--inbox-url", default="", help="attach to an already-running adapter instead of starting one")
    parser.add_argument("--inbox-token", default=os.environ.get("FIAM_INBOX_TOKEN", ""), help="bearer token for an attached adapter")
    parser.add_argument("--port", type=int, default=None, help="port for the adapter started by this runner (0/random)")
    parser.add_argument("--api-timeout", type=float, default=900.0)
    parser.add_argument("--browser-timeout", type=float, default=900.0)
    parser.add_argument("--browser-workdir", default="", help="directory with node_modules/playwright for the e2e")
    parser.add_argument("--playwright-version", default="1.56.1")
    parser.add_argument("--require-hosted-ai", action="store_true", default=True)
    parser.add_argument("--no-require-hosted-ai", dest="require_hosted_ai", action="store_false")
    parser.add_argument("--purge-mail", action="store_true", default=True)
    parser.add_argument("--no-purge-mail", dest="purge_mail", action="store_false")
    parser.add_argument("--keep-accounts", action="store_true", help="local diagnostic only; refused for production")
    parser.add_argument("--dry-run", action="store_true", help="validate configuration and preflight, then exit")
    args = parser.parse_args()

    run_id = time.strftime("%Y%m%dT%H%M%SZ", time.gmtime()) + "-" + secrets.token_hex(4)
    out_dir = Path(args.out_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    log_dir = out_dir / "logs"
    log_dir.mkdir(parents=True, exist_ok=True)
    api_log = log_dir / "api.log"
    browser_log = log_dir / "browser.log"
    adapter_log = log_dir / "adapter.log"

    pool_raw = args.address_pool.strip()
    if not pool_raw and args.address_env:
        pool_raw = os.environ.get(args.address_env, "")
    addresses = [normalize_address(a) for a in pool_raw.split(",") if a.strip()]
    if len(addresses) < 6:
        print(f"ERROR: at least 6 dedicated addresses are required; got {len(addresses)}", file=sys.stderr)
        return 2
    if len(set(addresses)) != len(addresses):
        print("ERROR: address pool contains duplicates", file=sys.stderr)
        return 2
    if any(not valid_address(a) for a in addresses):
        print("ERROR: invalid address in pool", file=sys.stderr)
        return 2
    local_base = bool(LOCAL_BASE_RE.match(args.base))
    if args.mode == "real" and args.allow_local:
        print("ERROR: --mode real cannot be combined with --allow-local", file=sys.stderr)
        return 2
    if args.mode == "local" and not args.allow_local:
        print("ERROR: local mode requires --allow-local", file=sys.stderr)
        return 2
    if args.mode == "local" and not local_base:
        print("ERROR: local mode requires a loopback --base", file=sys.stderr)
        return 2
    if not args.allow_local and any(a.endswith("@example.test") for a in addresses):
        print("ERROR: production addresses must not be example.test; use dedicated verified destinations", file=sys.stderr)
        return 2
    if args.keep_accounts and not args.allow_local:
        print("ERROR: --keep-accounts is refused for production", file=sys.stderr)
        return 2
    if not re.fullmatch(r"[0-9a-f]{40}", args.expect_commit):
        print("ERROR: --expect-commit must be 40 lowercase hex characters", file=sys.stderr)
        return 2
    if not API_SCRIPT.is_file() or not BROWSER_E2E.is_file() or not ADAPTER.is_file():
        print("ERROR: required runner script is missing", file=sys.stderr)
        return 2
    args.addresses = addresses

    # Preflight: exact gateway provenance and adapter health.
    try:
        status, health = http_json(args.base + "/health", timeout=10)
    except Exception as exc:  # noqa: BLE001
        print(f"ERROR: gateway health request failed: {type(exc).__name__}", file=sys.stderr)
        return 2
    if status != 200 or not isinstance(health, dict) or health.get("status") != "ok" or health.get("sourceCommit") != args.expect_commit:
        print(f"ERROR: gateway health/provenance mismatch: status={status} commit={(health or {}).get('sourceCommit') if isinstance(health, dict) else None} expected={args.expect_commit}", file=sys.stderr)
        return 2
    print(f"preflight: gateway commit {args.expect_commit} OK")

    api_addresses = addresses[:4]
    browser_addresses = addresses[4:6]
    if not args.inbox_url:
        args.inbox_token = args.inbox_token or secrets.token_urlsafe(48)
    if args.mode == "real" and not args.inbox_url and not args.imap_host:
        print("ERROR: production mode requires --imap-host or --inbox-url", file=sys.stderr)
        return 2
    if args.mode == "local" and not args.inbox_url and not args.imap_host and not args.allow_local:
        print("ERROR: local mode requires --imap-host or an ingest adapter", file=sys.stderr)
        return 2
    if args.inbox_url and (args.mode == "real" or not loopback_adapter_url(args.inbox_url)
                           or urlsplit(args.inbox_url).path not in ("", "/")):
        print("ERROR: real mode requires its own adapter; local attachments require a canonical loopback origin", file=sys.stderr)
        return 2
    inbox_url = args.inbox_url
    inbox_token = args.inbox_token
    adapter_process: subprocess.Popen[str] | None = None
    adapter_started = False
    adapter_scope_ok = False
    adapter_mode = ""
    mailbox_digest = ""
    api_result: subprocess.CompletedProcess[str] | None = None
    browser_result: subprocess.CompletedProcess[str] | None = None
    api_counts = (0, 0, 0)
    browser_counts = (0, 0, 0)
    purge_result: dict[str, Any] | None = None
    adapter_stopped = False
    evidence: dict[str, Any] = {
        "runId": run_id,
        "startedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "mode": args.mode,
        "base": args.base,
        "expectedCommit": args.expect_commit,
        "gatewayHealth": health,
        "addresses": [address_digest(a) for a in addresses],
        "apiAddresses": [address_digest(a) for a in api_addresses],
        "browserAddresses": [address_digest(a) for a in browser_addresses],
        "adapter": {"started": False, "mode": "", "mailbox": "", "purged": None, "remaining": None, "errors": []},
        "api": {"exitCode": None, "passed": 0, "failed": 0, "total": 0, "log": "logs/api.log"},
        "browser": {"exitCode": None, "passed": 0, "failed": 0, "total": 0, "log": "logs/browser.log"},
        "cleanup": {"accounts": None, "mail": None, "adapterStopped": False},
        "nonClaims": [
            "A local ingest seam is not production delivery.",
            "A green suite is not independent external delivery; Grok/founder confirmation is still required.",
            "This runner does not deploy, commission the mail relay, or grant production authorization.",
        ],
    }

    def write_evidence(exit_code: int) -> None:
        evidence["finishedAt"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        evidence["exitCode"] = exit_code
        evidence["cleanup"]["adapterStopped"] = adapter_stopped
        if api_result is not None:
            evidence["api"]["exitCode"] = api_result.returncode
            evidence["api"]["passed"], evidence["api"]["failed"], evidence["api"]["total"] = api_counts
        if browser_result is not None:
            evidence["browser"]["exitCode"] = browser_result.returncode
            evidence["browser"]["passed"], evidence["browser"]["failed"], evidence["browser"]["total"] = browser_counts
        if purge_result is not None:
            evidence["adapter"]["purged"] = purge_result.get("purged")
            evidence["adapter"]["remaining"] = purge_result.get("remaining")
            evidence["adapter"]["errors"] = purge_result.get("errors", [])
        (out_dir / "run.json").write_text(json.dumps(evidence, indent=2, sort_keys=True) + "\n", encoding="utf-8")
        print(f"evidence: {out_dir / 'run.json'}")

    try:
        if args.dry_run:
            print("dry run: configuration and preflight OK")
            write_evidence(0)
            return 0

        if args.inbox_url:
            inbox_url = args.inbox_url.rstrip("/")
            if not inbox_token:
                print("ERROR: --inbox-token is required when attaching to an adapter", file=sys.stderr)
                return 2
            adapter_mode_body = wait_health(inbox_url, inbox_token, timeout=10)
            adapter_mode = str(adapter_mode_body.get("mode", ""))
            mailbox_digest = str(adapter_mode_body.get("mailbox", ""))
            evidence["adapter"].update({"started": False, "mode": adapter_mode, "mailbox": mailbox_digest})
            if args.mode == "real" and adapter_mode != "imap":
                print(f"ERROR: attached adapter mode is {adapter_mode!r}, production requires 'imap'", file=sys.stderr)
                return 2
            if args.mode == "local" and adapter_mode not in ("ingest", "imap"):
                print(f"ERROR: attached adapter mode is {adapter_mode!r}, local allows 'ingest' or 'imap'", file=sys.stderr)
                return 2
        else:
            if args.keep_accounts:
                print("ERROR: --keep-accounts is refused", file=sys.stderr)
                return 2
            adapter_process, inbox_url, _ = start_adapter(args, adapter_log)
            adapter_started = True
            evidence["adapter"]["started"] = True
            # The adapter's READY URL is the loopback URL; use it for the runner.
            inbox_url = inbox_url.rstrip("/")
            adapter_mode_body = wait_health(inbox_url, args.inbox_token, timeout=10)
            adapter_mode = str(adapter_mode_body.get("mode", ""))
            mailbox_digest = str(adapter_mode_body.get("mailbox", ""))
            evidence["adapter"].update({"mode": adapter_mode, "mailbox": mailbox_digest})
            expected_mode = "imap" if args.mode == "real" else ("ingest" if args.allow_local and not args.imap_host else "imap")
            if adapter_mode != expected_mode:
                print(f"ERROR: adapter mode {adapter_mode!r} != expected {expected_mode!r}", file=sys.stderr)
                return 2
            print(f"preflight: real inbox adapter mode={adapter_mode} mailbox={mailbox_digest[:12]}… addresses={len(addresses)} OK")

        adapter_scope_ok = adapter_scope_verified(adapter_mode_body, addresses)
        if not adapter_scope_ok:
            print("ERROR: adapter address scope mismatch; cleanup refused", file=sys.stderr)
            return 2

        api_env = {key: value for key, value in os.environ.items() if key not in {"FIAM_INBOX_IMAP_PASSWORD", args.imap_password_env}}
        api_command = [
            sys.executable, str(API_SCRIPT),
            "--base", args.base,
            "--expect-commit", args.expect_commit,
            "--email-inbox", inbox_url,
            "--email-inbox-token", args.inbox_token,
            "--email-a", api_addresses[0],
            "--email-b", api_addresses[1],
            "--email-c", api_addresses[2],
            "--email-unverified", api_addresses[3],
        ]
        if args.require_hosted_ai:
            api_command.append("--require-hosted-ai")
        if args.allow_local:
            api_command.append("--allow-local")
        if args.keep_accounts:
            api_command.append("--keep-accounts")
        print("running API acceptance …")
        api_result = run_command(api_command, ROOT, api_env, args.api_timeout, api_log)
        api_counts = parse_counts(api_log.read_text(encoding="utf-8", errors="replace"))
        print(f"API acceptance: exit={api_result.returncode} passed={api_counts[0]} failed={api_counts[1]} total={api_counts[2]}")

        if api_result.returncode != 0:
            write_evidence(1)
            return 1

        browser_env = {key: value for key, value in os.environ.items() if key not in {"FIAM_INBOX_IMAP_PASSWORD", args.imap_password_env}}
        browser_env.update({
            "FIAM_REAL_INBOX": "1",
            "FIAM_INBOX_URL": inbox_url,
            "FIAM_INBOX_TOKEN": args.inbox_token,
            "FIAM_INBOX_MODE": adapter_mode,
            "FIAM_INBOX_EMAIL_A": browser_addresses[0],
            "FIAM_INBOX_EMAIL_B": browser_addresses[1],
        })
        if args.allow_local:
            browser_env["FIAM_ALLOW_LOCAL"] = "1"
        browser_cwd: Path | None = Path(args.browser_workdir).resolve() if args.browser_workdir else None
        if browser_cwd is None:
            browser_cwd = Path(tempfile.mkdtemp(prefix="fiam-browser-"))
            npm = subprocess.run(["npm", "install", f"playwright@{args.playwright_version}"],
                                cwd=browser_cwd, capture_output=True, text=True, timeout=180)
            if npm.returncode != 0:
                browser_log.write_text(sanitize(npm.stdout + "\n" + npm.stderr), encoding="utf-8")
                print("ERROR: Playwright installation failed", file=sys.stderr)
                write_evidence(1)
                return 1
            install = subprocess.run(["npx", "playwright", "install", "chromium-headless-shell"],
                                     cwd=browser_cwd, capture_output=True, text=True, timeout=300)
            if install.returncode != 0:
                browser_log.write_text(sanitize(install.stdout + "\n" + install.stderr), encoding="utf-8")
                print("ERROR: Playwright Chromium installation failed", file=sys.stderr)
                write_evidence(1)
                return 1
        artifact_dir = out_dir / "browser-artifacts"
        artifact_dir.mkdir(parents=True, exist_ok=True)
        print("running browser acceptance …")
        browser_command = ["node", str(BROWSER_E2E), args.base, str(artifact_dir)]
        browser_result = run_command(browser_command, browser_cwd, browser_env, args.browser_timeout, browser_log)
        browser_counts = parse_counts(browser_log.read_text(encoding="utf-8", errors="replace"))
        print(f"browser acceptance: exit={browser_result.returncode} passed={browser_counts[0]} failed={browser_counts[1]} total={browser_counts[2]}")

        if browser_result.returncode != 0:
            write_evidence(1)
            return 1

        purge_result = None
        if args.purge_mail:
            status, purge_body = http_json(inbox_url + "/purge", args.inbox_token, timeout=20, method="POST")
            if status == 200 and isinstance(purge_body, dict):
                purge_result = purge_body
                evidence["adapter"]["purged"] = purge_body.get("purged")
                evidence["adapter"]["remaining"] = purge_body.get("remaining")
                evidence["adapter"]["errors"] = purge_body.get("errors", [])
                print(f"purged test mail: {purge_body.get('purged')} remaining={purge_body.get('remaining')}")
                if not purge_verified(status, purge_body):
                    print("ERROR: test mail cleanup did not empty the dedicated inbox", file=sys.stderr)
                    write_evidence(1)
                    return 1
            else:
                print(f"ERROR: mail purge failed: status={status} body={purge_body}", file=sys.stderr)
                write_evidence(1)
                return 1
        else:
            print("WARNING: --no-purge-mail leaves test mail in the dedicated inbox", file=sys.stderr)

        evidence["cleanup"]["accounts"] = "verified" if cleanup_verified(api_log.read_text(encoding="utf-8", errors="replace"), browser_log.read_text(encoding="utf-8", errors="replace")) else "not verified"
        evidence["cleanup"]["mail"] = "purged" if args.purge_mail else "not purged"
        if evidence["cleanup"]["accounts"] != "verified":
            print("ERROR: account cleanup evidence is incomplete", file=sys.stderr)
            write_evidence(1)
            return 1
        write_evidence(0)
        print(f"PRODUCTION INBOX ACCEPTANCE PASSED: run {run_id}")
        return 0
    except Exception as exc:  # noqa: BLE001 - always write evidence, never a bare traceback in the release log
        print(f"ERROR: {type(exc).__name__}: {exc}", file=sys.stderr)
        write_evidence(1)
        return 1
    finally:
        if args.purge_mail and inbox_url and adapter_scope_ok and purge_result is None:
            try:
                status, purge_body = http_json(inbox_url + "/purge", args.inbox_token, timeout=20, method="POST")
                if status == 200 and isinstance(purge_body, dict):
                    purge_result = purge_body
                    evidence["adapter"]["purged"] = purge_body.get("purged")
                    evidence["adapter"]["remaining"] = purge_body.get("remaining")
                    evidence["adapter"]["errors"] = purge_body.get("errors", [])
                    evidence["cleanup"]["mail"] = "purged" if purge_verified(status, purge_body) else "not verified"
            except Exception:  # noqa: BLE001 - best effort; the main path reports it
                pass
        if adapter_process is not None:
            stop_adapter(adapter_process, adapter_log)
            adapter_stopped = True
            evidence["cleanup"]["adapterStopped"] = True
        # The evidence may be written twice; keep the final state consistent.
        if (out_dir / "run.json").exists():
            try:
                current = json.loads((out_dir / "run.json").read_text(encoding="utf-8"))
                current["cleanup"]["adapterStopped"] = adapter_stopped
                if purge_result is not None:
                    current["adapter"].update({key: evidence["adapter"].get(key) for key in ("purged", "remaining", "errors")})
                    current["cleanup"]["mail"] = evidence["cleanup"]["mail"]
                current["finishedAt"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
                (out_dir / "run.json").write_text(json.dumps(current, indent=2, sort_keys=True) + "\n", encoding="utf-8")
            except Exception:  # noqa: BLE001
                pass


if __name__ == "__main__":
    raise SystemExit(main())
