#!/usr/bin/env python3
"""Fail-closed bridge from protected CI to the existing FIAM inbox orchestrator.

Credentials belong only in the existing protected environment. This bridge
never prints mailbox addresses, passwords, raw logs, or browser screenshots.
Its preflight and precommissioning probe are read-only and do not establish
delivery acceptance. IMAP port is configurable via FIAM_INBOX_IMAP_PORT
(default 993). TLS verification is never disabled.
"""

import argparse
import imaplib
import json
import os
import re
import ssl
import subprocess
import sys
from pathlib import Path

from production_inbox_acceptance import valid_address, normalize_address
from real_inbox_adapter import require_uidplus, selected_uidvalidity

ROOT = Path(__file__).resolve().parent
ORIGINS = {
    "https://aift-mcp-gateway.aifreedomtrust.workers.dev",
    "https://booksmith.aifreedomtrust.com",
}


def parse_port(port_s):
    port = int(port_s) if port_s else 993
    if not 1 <= port <= 65535:
        raise ValueError("invalid IMAP port")
    return port


def build_ssl_context(ca_file=None):
    ca_path = (ca_file if ca_file is not None else os.environ.get("FIAM_INBOX_CA_FILE", "")).strip()
    if ca_path:
        path = Path(ca_path)
        if not path.is_file():
            raise ValueError("invalid CA bundle path")
        ctx = ssl.create_default_context(cafile=str(path))
    else:
        ctx = ssl.create_default_context()
    ctx.check_hostname = True
    ctx.verify_mode = ssl.CERT_REQUIRED
    return ctx


def probe_config():
    """Read-only precommissioning probe configuration (never grants production acceptance)."""
    host, user, password, port_s = (
        os.environ.get(name, "") for name in (
            "FIAM_INBOX_IMAP_HOST", "FIAM_INBOX_IMAP_USER",
            "FIAM_INBOX_IMAP_PASSWORD", "FIAM_INBOX_IMAP_PORT")
    )
    port = parse_port(port_s)
    if not host or not user or not password:
        raise ValueError("mailbox configuration absent")
    return host, user, password, port


def config():
    if os.environ.get("FIAM_INBOX_COMMISSIONED") != "verified":
        raise ValueError("commissioning flag absent")
    host, user, password, pool, port_s = (
        os.environ.get(name, "") for name in (
            "FIAM_INBOX_IMAP_HOST", "FIAM_INBOX_IMAP_USER",
            "FIAM_INBOX_IMAP_PASSWORD", "FIAM_ACCEPTANCE_ADDRESSES",
            "FIAM_INBOX_IMAP_PORT")
    )
    port = parse_port(port_s)
    addresses = [normalize_address(value) for value in pool.split(",") if value.strip()]
    if not host or not user or not password:
        raise ValueError("mailbox configuration absent")
    if (len(addresses) < 6 or len(addresses) != len(set(addresses))
            or any(not valid_address(a) or a.endswith("@example.test") for a in addresses)):
        raise ValueError("invalid dedicated address pool")
    return host, user, password, port


def preflight(host, user, password, port, ca_file=None):
    # Read-only selection of the dedicated, operator-authorized mailbox.
    # TLS verification remains strictly enabled (CERT_REQUIRED + check_hostname).
    ctx = build_ssl_context(ca_file=ca_file)
    with imaplib.IMAP4_SSL(host, port, ssl_context=ctx, timeout=15) as client:
        client.login(user, password)
        require_uidplus(client)
        status, _ = client.select("INBOX", readonly=True)
        if status != "OK":
            raise RuntimeError("mailbox not readable")
        selected_uidvalidity(client)


def counts(value, minimum):
    if not isinstance(value, dict):
        return None
    keys = ("exitCode", "passed", "failed", "total")
    result = {key: value.get(key) for key in keys}
    if any(type(n) is not int for n in result.values()):
        return None
    if (result["exitCode"] != 0 or result["failed"] != 0
            or result["passed"] != result["total"] or result["total"] < minimum):
        return None
    return result


def verified_receipt(raw, sha):
    if not isinstance(raw, dict):
        return None
    if raw.get("mode") != "real" or raw.get("expectedCommit") != sha or raw.get("exitCode") != 0:
        return None
    health, adapter, cleanup = (raw.get(k) for k in ("gatewayHealth", "adapter", "cleanup"))
    if not all(isinstance(v, dict) for v in (health, adapter, cleanup)):
        return None
    if health.get("sourceCommit") != sha or health.get("status") != "ok":
        return None
    if (adapter.get("mode") != "imap" or adapter.get("remaining") != 0
            or adapter.get("errors") or type(adapter.get("purged")) is not int
            or adapter["purged"] < 1):
        return None
    if (cleanup.get("accounts") != "verified" or cleanup.get("mail") != "purged"
            or cleanup.get("adapterStopped") is not True):
        return None
    api, browser = counts(raw.get("api"), 86), counts(raw.get("browser"), 63)
    if api is None or browser is None:
        return None
    return {"schema": "fiam-ci-receipt-v1", "mode": "real", "sourceCommit": sha,
            "api": api, "browser": browser, "mailPurged": adapter["purged"],
            "mailRemaining": 0, "accountsCleaned": True, "adapterStopped": True,
            "exitCode": 0}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=("probe", "preflight", "run"))
    parser.add_argument("--base")
    parser.add_argument("--expect-commit")
    parser.add_argument("--workdir")
    parser.add_argument("--out-dir")
    args = parser.parse_args()
    try:
        if args.action == "probe":
            host, user, password, port = probe_config()
            preflight(host, user, password, port)
            print("Precommissioning read-only IMAP TLS/UIDPLUS probe passed; NOT production delivery acceptance.")
            return 0
        host, user, password, port = config()
        if args.action == "preflight":
            preflight(host, user, password, port)
            print("Commissioned IMAP TLS login, UIDPLUS and read-only mailbox identity checks passed; not delivery acceptance.")
            return 0
        if (args.base not in ORIGINS or not re.fullmatch(r"[0-9a-f]{40}", args.expect_commit or "")
                or not args.workdir or not args.out_dir):
            raise ValueError("invalid acceptance target")
        out = Path(args.out_dir)
        out.mkdir(mode=0o700, parents=True, exist_ok=False)
        # Keep all raw artifacts on the ephemeral runner; only the allowlisted
        # receipt below is published. A failed child never yields a success receipt.
        result = subprocess.run([
            sys.executable, str(ROOT / "production_inbox_acceptance.py"),
            "--mode", "real", "--base", args.base, "--expect-commit", args.expect_commit,
            "--address-env", "FIAM_ACCEPTANCE_ADDRESSES", "--imap-host", host,
            "--imap-port", str(port),
            "--imap-user", user, "--imap-password-env", "FIAM_INBOX_IMAP_PASSWORD",
            "--port", "8788", "--browser-workdir", args.workdir,
            "--api-timeout", "420", "--browser-timeout", "420",
            "--out-dir", str(out),
        ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=960, check=False)
        if result.returncode != 0:
            print("FIAM acceptance runner failed (nonzero exit); no success receipt.", file=sys.stderr)
            return 1
        raw = json.loads((out / "run.json").read_text(encoding="utf-8"))
        receipt = verified_receipt(raw, args.expect_commit)
        if receipt is None:
            raise ValueError("incomplete acceptance evidence")
        (out / "ci-receipt.json").write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
        print("Verified real-mode API/browser receipt for exact SHA.")
        return 0
    except (ValueError, OSError, RuntimeError, imaplib.IMAP4.error, subprocess.SubprocessError) as exc:
        # Exception messages can include private mailbox or transport details.
        print(f"FIAM CI blocked: {type(exc).__name__}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
