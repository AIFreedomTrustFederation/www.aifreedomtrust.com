#!/usr/bin/env python3
"""AIFT Federation MCP gateway — two-account acceptance script (aift-mcp/0.1).

Verifies the *deployed behavior* of https://booksmith.aifreedomtrust.com (canonical)
or https://aift-mcp-gateway.aifreedomtrust.workers.dev
(or a local `wrangler dev` instance) end to end, using only the Python stdlib:

  * two independent test accounts (A and B), registered through the public API;
  * the full Booksmith author lifecycle over MCP tools/call (book, chapters,
    propose -> review -> accept with the optimistic hash check, conflict with a
    fresh current record, citations, sources, figures, exports);
  * real artifact downloads with sha256 verification and zipfile integrity
    checks for epub/docx, PDF structure checks, illustrations embedded in every format;
  * Aetherion conversation (scoped tool actions) and the served web app (CSP);
  * the security negatives: anonymous rejected, malformed token rejected,
    cross-tenant access denied, revoked token rejected, deleted account gone;
  * account cleanup: both accounts are deleted (with password confirmation).

Exit code 0 = every check passed. Any failure prints the failing check and exits 1.
Usage:
  python3 scripts/mcp_acceptance.py --base http://127.0.0.1:8787 --email-capture http://127.0.0.1:8788
  python3 scripts/mcp_acceptance.py --base https://aift-mcp-gateway.aifreedomtrust.workers.dev --email-inbox http://127.0.0.1:8788 --email-a acceptance-a@example.test --email-b acceptance-b@example.test --email-c acceptance-c@example.test --email-unverified acceptance-u@example.test --expect-commit <40-hex sha> --require-hosted-ai

The FIAM-03 account flow requires a real inbox adapter implementing
GET /health (mode "imap") and GET /messages returning a JSON list of
{to, subject, text, uid}. The production runner starts an IMAP adapter against a
dedicated verified mailbox. --email-capture is a local test seam only; it is
refused against a non-local gateway unless --allow-test-capture is explicitly
set. Production must never use --email-capture.
"""
import argparse
import base64
import hashlib
import json
import secrets
import sys
import time
import urllib.error
import urllib.request
import uuid
import zipfile
import io
import re

# 64x48 baseline JPEG (author illustration fixture; same bytes as the unit-test fixture).
FIXTURE_JPEG_B64 = "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAwAEADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDzCiiisT58KK67wD4Ok8USzSzTNb2MDKGdUyZCeSqnoDjqecZXg5r2zR9B0vRlA0yxggYKV8wLlyCckFz8xGfU9h6V5eMzWlhZciXNL+up6eDyupiY87donzLRX0/qmk6fqsXl6lZwXKhWVTIgJUHrtPVT05GDwK8e+IngUaDE2pabIz2DS7WhKkmAHp83dc5GTgjKjknNThM4pYiShJcrfzKxeU1MPFzi+ZI4GiiivWPKCiiigD6a8NaYNG0CxsAFDQRAPtYkFzy5BPOCxJ/GtKqWiahHqukWd/FtC3ESyFVfcFJHK59Qcg+4q7X55VcnNue99fU+/pqKglDa2gVFd28V3aTW1wu+GZGjkXJGVIwRkc9DUtNmkjhieWZ1jiRSzOxwFA5JJ7CoV76Fu1tT5d1G0ksNQubOYq0tvK0TFTkEqSDj24qvVvVrz+0NVvb3Z5f2mZ5tmc7dzE4z361Ur9EhflXNufn87cz5dgoooqiTvvhv42j0FZLDVWnewdgYmX5hASfm467TnJx0I4BJNe02tzBdwLPaTRTwvnbJE4ZTg4OCOOor5YqxY3t3YSmWxuZ7aUrtLwyFCR1xkduB+VePjcohiJOpB8re/Znr4PNp4eKpzV0vvPqKaSOGJ5ZnWOJFLM7HAUDkknsK8m+JPjuC8tJdJ0SWUqXK3FwhASRMcqp6kEnk8dO4Nec3+pX2obPt97c3Xl52efKz7c9cZPHQflVSoweTQoTVSo+Zr7isXnE60XCmrJ/eFFFFe2eMf//Z"


class Check:
    def __init__(self):
        self.results = []

    def record(self, name, ok, detail=""):
        self.results.append({"name": name, "ok": bool(ok), "detail": str(detail)[:400]})
        mark = "PASS" if ok else "FAIL"
        print(f"[{mark}] {name}" + (f" — {detail}" if detail and not ok else ""))
        return ok

    @property
    def passed(self):
        return sum(1 for r in self.results if r["ok"])

    @property
    def failed(self):
        return sum(1 for r in self.results if not r["ok"])


class Abort(Exception):
    """A step the rest of the run depends on failed; stop with a diagnostic."""

    def __init__(self, step, status, body):
        super().__init__(step)
        self.step, self.status, self.body = step, status, body


def excerpt(body, limit=160):
    """Short, single-line response excerpt for diagnostics (never a token)."""
    if isinstance(body, dict):
        body = {k: ("<redacted>" if k in ("token", "password") else v) for k, v in body.items()}
    text = body if isinstance(body, str) else json.dumps(body, default=str)
    text = " ".join(str(text).split())
    return text[:limit] + ("…" if len(text) > limit else "")


def require_session(step, status, body):
    if status != 200 or not isinstance(body, dict) or not isinstance(body.get("token"), str):
        raise Abort(step, status, body)
    return body["token"]


USER_AGENT = "aift-mcp-acceptance/1.0 (+https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com)"


class Client:
    def __init__(self, base, ip=None):
        self.base = base.rstrip("/")
        self.ip = ip

    def request(self, method, path, body=None, token=None, timeout=30):
        url = self.base + path
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(url, data=data, method=method)
        req.add_header("content-type", "application/json")
        # Cloudflare Browser Integrity Check answers the default "Python-urllib"
        # User-Agent with 403 / error 1010 on workers.dev, so identify the client.
        req.add_header("user-agent", USER_AGENT)
        # Give each acceptance run its own source IP so the per-address and
        # per-IP registration windows do not bleed between runs. Cloudflare
        # overwrites this header with the real edge address in production.
        if self.ip:
            req.add_header("cf-connecting-ip", self.ip)
        if token:
            req.add_header("authorization", f"Bearer {token}")
        try:
            with urllib.request.urlopen(req, timeout=timeout) as res:
                raw = res.read().decode()
                return res.status, (json.loads(raw) if raw else None)
        except urllib.error.HTTPError as e:
            raw = e.read().decode()
            try:
                return e.code, (json.loads(raw) if raw else None)
            except json.JSONDecodeError:
                return e.code, {"raw": raw[:200]}

    def rpc(self, token, method, params=None, msg_id=None, timeout=30):
        body = {"jsonrpc": "2.0", "id": msg_id if msg_id is not None else str(uuid.uuid4()), "method": method}
        if params is not None:
            body["params"] = params
        return self.request("POST", "/mcp/booksmith", body, token, timeout)

    def call_tool(self, token, name, arguments, expect_ok=True):
        status, body = self.rpc(token, "tools/call", {"name": name, "arguments": arguments})
        if status != 200:
            return status, None, body
        result = (body or {}).get("result", {})
        if result.get("isError"):
            return 200, None, result.get("structuredContent", {})
        return 200, result.get("structuredContent"), None


class Capture:
    """Polls a test email-capture endpoint (GET /messages -> JSON list).

    The gateway's webhook sender must be pointed at a capture service that
    implements GET /messages returning [{to, subject, text}, ...]. This is a
    test-deployment seam, never a production delivery path.
    """

    def __init__(self, base, token=None):
        self.base = base.rstrip("/")
        self.token = token
        self.client = Client(self.base)

    def messages(self):
        status, body = self.client.request("GET", "/messages", token=self.token)
        if status != 200 or not isinstance(body, list):
            return []
        return body

    def wait_for(self, to, timeout=30, predicate=None):
        deadline = time.time() + timeout
        while time.time() < deadline:
            for message in self.messages():
                if str(message.get("to", "")).lower() != to.lower():
                    continue
                if predicate is None or predicate(message):
                    return message
            time.sleep(0.5)
        return None

    def count_to(self, to):
        return sum(1 for m in self.messages() if str(m.get("to", "")).lower() == to.lower())


class RealInboxCapture(Capture):
    """A production IMAP adapter with a /health mode and mailbox digest.

    The adapter must report mode "imap" for production. "ingest" is the local
    test seam and is accepted only with --allow-local on a loopback gateway.
    """

    def __init__(self, base, allow_local=False, token=None):
        super().__init__(base, token=token)
        status, health = self.client.request("GET", "/health", token=token)
        if status != 200 or not isinstance(health, dict):
            raise Abort("inbox adapter health", status, health)
        self.mode = str(health.get("mode", ""))
        self.mailbox = str(health.get("mailbox", ""))
        if self.mode == "ingest" and not allow_local:
            raise Abort("inbox adapter mode", 0, {"mode": self.mode, "error": "ingest is a test seam; production requires imap"})
        if self.mode not in ("imap", "ingest"):
            raise Abort("inbox adapter mode", status, health)


def link_token(message, prefix):
    if not message:
        return None
    match = re.search(rf"#{prefix}=([A-Za-z0-9_-]+)", message.get("text", "") or "")
    return match.group(1) if match else None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", required=True)
    ap.add_argument("--expect-commit", nargs="?", const=True, default=None,
                    help="require /health to report a 40-hex commit; with a value, require exactly that commit")
    ap.add_argument("--require-hosted-ai", action="store_true",
                    help="require hosted Aetherion drafting (Workers AI) to be available and to work end to end")
    ap.add_argument("--email-capture", default=None,
                    help="test email-capture base URL with GET /messages; test deployments only, never production")
    ap.add_argument("--email-inbox", default=None,
                    help="production real-inbox adapter base URL with GET /health (mode imap) and GET /messages")
    ap.add_argument("--email-inbox-token", default=None,
                    help="bearer token for --email-inbox; keep it out of logs and evidence")
    ap.add_argument("--email-a", default=None, help="dedicated verified acceptance address for account A")
    ap.add_argument("--email-b", default=None, help="dedicated verified acceptance address for account B")
    ap.add_argument("--email-c", default=None, help="dedicated verified acceptance address for account C")
    ap.add_argument("--email-unverified", default=None, help="dedicated verified acceptance address for the unverified account")
    ap.add_argument("--allow-local", action="store_true",
                    help="local diagnostics: allow the ingest test seam and example.test addresses on a loopback gateway")
    ap.add_argument("--allow-test-capture", action="store_true",
                    help="local diagnostics: allow --email-capture against a non-loopback gateway")
    ap.add_argument("--keep-accounts", action="store_true", help="do not delete the test accounts at the end (local diagnostics only)")
    args = ap.parse_args()

    c = Client(args.base, ip=f"198.51.100.{secrets.randbelow(256) + 1}")
    checks = Check()
    state = {}
    local_base = bool(re.match(r"^https?://(?:127\.0\.0\.1|localhost)(?::\d+)?(?:/|$)", args.base, re.I))
    if args.keep_accounts and not args.allow_local:
        checks.record("keep-accounts is refused for production", False, "use a fresh address pool or clean up the run")
        return summarize(checks, args)
    if args.allow_local and not local_base:
        checks.record("allow-local requires a loopback gateway", False, f"base={args.base}")
        return summarize(checks, args)
    if args.email_capture and not args.allow_test_capture and not local_base:
        checks.record("test capture is not allowed against a non-local gateway", False,
                      "production must use --email-inbox with a real IMAP adapter; --email-capture is a test seam")
        return summarize(checks, args)
    if args.email_inbox and args.allow_local and not local_base:
        checks.record("allow-local inbox requires a loopback gateway", False, f"base={args.base}")
        return summarize(checks, args)
    try:
        run(c, checks, args, state)
    except Abort as a:
        checks.record(f"stopped: {a.step} failed", False, f"status={a.status} body={excerpt(a.body)}")
    except (KeyError, TypeError, IndexError, AttributeError, ValueError) as e:
        last = checks.results[-1]["name"] if checks.results else "start"
        checks.record("stopped: unexpected response shape", False, f"after '{last}': {type(e).__name__}: {e}")
    if not args.keep_accounts:
        best_effort_cleanup(c, state)
    return summarize(checks, args)


def best_effort_cleanup(c, state):
    """After an early stop, delete any test account this run created and can still reach."""
    for who in ("b", "a"):
        if state.get(f"cleaned_{who}") or not state.get(f"pw_{who}"):
            continue
        token = state.get(f"token_{who}")
        if not token:
            status, body = c.request("POST", "/accounts/v1/login", {"username": state[f"user_{who}"], "password": state[f"pw_{who}"]})
            token = body.get("token") if status == 200 and isinstance(body, dict) else None
        if token:
            status, _ = c.request("POST", "/accounts/v1/delete", {"password": state[f"pw_{who}"]}, token=token)
            print(f"[INFO] cleanup of test account {who.upper()} after early stop: status={status}")


def summarize(checks, args):
    total = len(checks.results)
    print(json.dumps({"passed": checks.passed, "failed": checks.failed, "total": total,
                      "base": args.base, "checks": checks.results}, indent=1))
    if checks.failed:
        print(f"ACCEPTANCE FAILED: {checks.failed}/{total} checks failed", file=sys.stderr)
        return 1
    print(f"ACCEPTANCE PASSED: {checks.passed}/{total} checks passed")
    return 0


def run(c, checks, args, state):
    run_tag = f"acc-{int(time.time())}-{secrets.token_hex(3)}"

    # --- 1. Health and provenance ------------------------------------------
    status, health = c.request("GET", "/health")
    checks.record("health endpoint answers", status == 200 and (health or {}).get("status") == "ok"
                  and (health or {}).get("service") == "aift-mcp-gateway", f"status={status} body={excerpt(health)}")
    if args.expect_commit:
        commit = (health or {}).get("sourceCommit", "")
        checks.record("health reports the deployed commit", len(commit) == 40 and all(ch in "0123456789abcdef" for ch in commit), commit)
        if isinstance(args.expect_commit, str):
            checks.record("health reports exactly the expected commit", commit == args.expect_commit, f"reported={commit} expected={args.expect_commit}")
    else:
        checks.record("health reports sourceCommit field", isinstance((health or {}).get("sourceCommit"), str), (health or {}).get("sourceCommit"))

    # --- 2. Security negatives first: anonymous and malformed tokens -------
    status, body = c.rpc(None, "ping")
    checks.record("anonymous JSON-RPC is rejected (401)", status == 401, f"status={status}")
    status, body = c.request("POST", "/mcp/booksmith", {"jsonrpc": "2.0", "id": "x", "method": "ping"}, token="not-a-real-token-at-all-1234567890")
    checks.record("malformed bearer token is rejected (401)", status == 401, f"status={status} body={excerpt(body)}")

    # --- 3. Two independent email-verified accounts (FIAM-03) ------------------
    if args.email_inbox:
        try:
            capture = RealInboxCapture(args.email_inbox, allow_local=args.allow_local, token=args.email_inbox_token)
        except Abort as exc:
            checks.record(f"real inbox adapter is ready ({exc.step})", False, f"status={exc.status} body={excerpt(exc.body)}")
            raise
        checks.record("inbox adapter reports real IMAP delivery", capture.mode == "imap" or (capture.mode == "ingest" and args.allow_local),
                      f"mode={capture.mode} mailbox={capture.mailbox[:12] if capture.mailbox else 'unknown'}")
    elif args.email_capture:
        capture = Capture(args.email_capture)
    else:
        checks.record("FIAM-03 email acceptance requires --email-inbox <url> (or local --email-capture)", False,
                      "production requires a real IMAP adapter; --email-capture is a local test seam only")
        raise Abort("email inbox", 0, None)
    pw_a = secrets.token_urlsafe(12)
    pw_b = secrets.token_urlsafe(12)
    user_a, user_b = f"{run_tag}-a", f"{run_tag}-b"
    if args.email_a:
        email_a = args.email_a
    elif args.allow_local:
        email_a = f"{user_a}@example.test"
    else:
        checks.record("dedicated verified address for account A is required", False, "production requires --email-a")
        raise Abort("account A address", 0, None)
    if args.email_b:
        email_b = args.email_b
    elif args.allow_local:
        email_b = f"{user_b}@example.test"
    else:
        checks.record("dedicated verified address for account B is required", False, "production requires --email-b")
        raise Abort("account B address", 0, None)
    if args.email_c:
        email_c = args.email_c
    elif args.allow_local:
        email_c = f"{run_tag}-c@example.test"
    else:
        checks.record("dedicated verified address for account C is required", False, "production requires --email-c")
        raise Abort("account C address", 0, None)
    if args.email_unverified:
        unverified_email = args.email_unverified
    elif args.allow_local:
        unverified_email = f"{run_tag}-unverified@example.test"
    else:
        checks.record("dedicated verified address for the unverified account is required", False, "production requires --email-unverified")
        raise Abort("unverified address", 0, None)
    if not args.allow_local:
        for label, address in (("A", email_a), ("B", email_b), ("C", email_c), ("unverified", unverified_email)):
            if address.endswith("@example.test"):
                checks.record(f"production address {label} is dedicated (not example.test)", False, address)
                raise Abort("dedicated address", 0, None)

    def register_verify(who, user, password, email):
        status, body = c.request("POST", "/accounts/v1/register", {"username": user, "password": password, "email": email})
        if not checks.record(f"account {who} registers with a generic 202", status == 202 and (body or {}).get("status") == "pending_verification", f"status={status} body={excerpt(body)}"):
            raise Abort(f"account {who} registers", status, body)
        message = capture.wait_for(email, timeout=30)
        token = link_token(message, "verify-email")
        if not checks.record(f"account {who} receives a verification link", bool(token), "no verification link in capture"):
            raise Abort(f"account {who} verification", 0, None)
        status, body = c.request("POST", "/accounts/v1/verify-email", {"token": token})
        if not checks.record(f"account {who} verifies its email", status == 200 and (body or {}).get("verified") is True, f"status={status} body={excerpt(body)}"):
            raise Abort(f"account {who} verifies", status, body)

    register_verify("A", user_a, pw_a, email_a)
    register_verify("B", user_b, pw_b, email_b)
    state.update(user_a=user_a, pw_a=pw_a, user_b=user_b, pw_b=pw_b, email_a=email_a, email_b=email_b)
    status, body = c.request("POST", "/accounts/v1/login", {"username": user_a, "password": "wrong-password-!!"})
    checks.record("wrong password is rejected", status == 401, f"status={status} body={excerpt(body)}")

    status, session_a = c.request("POST", "/accounts/v1/login", {"username": user_a, "password": pw_a})
    checks.record("account A logs in", status == 200 and (session_a or {}).get("audience") == "aift-mcp" and "booksmith:write" in (session_a or {}).get("scopes", []), f"status={status} body={excerpt(session_a)}")
    token_a = state["token_a"] = require_session("account A login", status, session_a)
    status, session_b = c.request("POST", "/accounts/v1/login", {"username": user_b, "password": pw_b})
    checks.record("account B logs in", status == 200 and (session_b or {}).get("audience") == "aift-mcp", f"status={status} body={excerpt(session_b)}")
    token_b = state["token_b"] = require_session("account B login", status, session_b)

    # --- 3b. FIAM-03 email adversarial checks --------------------------------
    dup_pw = secrets.token_urlsafe(12)
    dup_user = f"{run_tag}-dup"
    status, body = c.request("POST", "/accounts/v1/register", {"username": dup_user, "password": dup_pw, "email": email_a})
    checks.record("duplicate email returns the same generic 202", status == 202 and (body or {}).get("status") == "pending_verification", f"status={status} body={excerpt(body)}")
    status, body = c.request("POST", "/accounts/v1/login", {"username": dup_user, "password": dup_pw})
    checks.record("duplicate-email account cannot sign in", status in (401, 403), f"status={status} body={excerpt(body)}")

    unverified_user = f"{run_tag}-unverified"
    unverified_pw = secrets.token_urlsafe(12)
    status, body = c.request("POST", "/accounts/v1/register", {"username": unverified_user, "password": unverified_pw, "email": unverified_email})
    checks.record("unverified account registers", status == 202, f"status={status}")
    status, body = c.request("POST", "/accounts/v1/login", {"username": unverified_user, "password": unverified_pw})
    checks.record("unverified account cannot sign in (403 email_not_verified)", status == 403 and (body or {}).get("code") == "email_not_verified", f"status={status} body={excerpt(body)}")

    c_user = f"{run_tag}-c"
    c_pw = secrets.token_urlsafe(12)
    c_email = email_c
    status, body = c.request("POST", "/accounts/v1/register", {"username": c_user, "password": c_pw, "email": c_email})
    checks.record("account C registers", status == 202, f"status={status}")
    c_message = capture.wait_for(c_email, timeout=20)
    c_token = link_token(c_message, "verify-email")
    checks.record("C receives a verification link", bool(c_token), "no link in capture")
    if c_token:
        status, body = c.request("POST", "/accounts/v1/verify-email", {"token": c_token})
        checks.record("verification link is accepted once", status == 200 and (body or {}).get("verified") is True, f"status={status} body={excerpt(body)}")
        status, body = c.request("POST", "/accounts/v1/verify-email", {"token": c_token})
        checks.record("verification link is single-use", status == 410 and (body or {}).get("code") == "token_invalid", f"status={status} body={excerpt(body)}")
        status, session_c = c.request("POST", "/accounts/v1/login", {"username": c_user, "password": c_pw})
        if status == 200:
            status, body = c.request("POST", "/accounts/v1/delete", {"password": c_pw}, token=session_c["token"])
            checks.record("C account deleted (cleanup)", status == 200 and (body or {}).get("deleted") is True, f"status={status} body={excerpt(body)}")

    unknown_email = f"nobody-{run_tag}@example.test"
    # The per-address one-minute resend interval must have passed since the
    # verification email before the reset request can send.
    time.sleep(61)
    a_before = capture.count_to(email_a)
    status_u, body_u = c.request("POST", "/accounts/v1/forgot-password", {"email": unknown_email})
    status_a, body_a = c.request("POST", "/accounts/v1/forgot-password", {"email": email_a})
    checks.record("unknown and known reset responses are identical", status_u == 202 and status_a == 202 and body_u == body_a, f"unknown={excerpt(body_u)} known={excerpt(body_a)}")
    checks.record("known account receives exactly one reset link", capture.count_to(email_a) == a_before + 1, f"count={capture.count_to(email_a)} baseline={a_before}")
    reset_message = capture.wait_for(email_a, timeout=10, predicate=lambda m: "reset-password" in (m.get("text") or ""))
    reset_token = link_token(reset_message, "reset-password")
    checks.record("reset link is present", bool(reset_token), "no reset link in capture")

    old_token_a = state.get("token_a")
    new_pw = secrets.token_urlsafe(18)
    if reset_token:
        status, body = c.request("POST", "/accounts/v1/reset-password", {"token": reset_token, "newPassword": new_pw})
        checks.record("reset succeeds and mints no session", status == 200 and (body or {}).get("reset") is True and "token" not in (body or {}), f"status={status} body={excerpt(body)}")
        checks.record("reset response leaks no token or email", reset_token not in json.dumps(body) and email_a not in json.dumps(body), "response contains a secret")
        status, body = c.request("POST", "/accounts/v1/login", {"username": user_a, "password": pw_a})
        checks.record("old password no longer works after reset", status == 401, f"status={status} body={excerpt(body)}")
        if old_token_a:
            status, body = c.rpc(old_token_a, "ping")
            checks.record("reset revoked the old session", status == 401, f"status={status}")
        status, session_a2 = c.request("POST", "/accounts/v1/login", {"username": user_a, "password": new_pw})
        checks.record("new password signs in after reset", status == 200 and (session_a2 or {}).get("audience") == "aift-mcp", f"status={status} body={excerpt(session_a2)}")
        token_a = state["token_a"] = require_session("account A re-login after reset", status, session_a2)
        pw_a = new_pw
        state["pw_a"] = pw_a

    c.request("POST", "/accounts/v1/resend-verification", {"email": unverified_email})
    time.sleep(1.1)
    resend_after_first = capture.count_to(unverified_email)
    c.request("POST", "/accounts/v1/resend-verification", {"email": unverified_email})
    resend_after_second = capture.count_to(unverified_email)
    checks.record("second immediate resend is throttled", resend_after_second == resend_after_first, f"after_first={resend_after_first} after_second={resend_after_second}")

    u_message = capture.wait_for(unverified_email, timeout=10)
    u_token = link_token(u_message, "verify-email")
    if u_token:
        status, body = c.request("POST", "/accounts/v1/verify-email", {"token": u_token})
        if status == 200:
            status, session_u = c.request("POST", "/accounts/v1/login", {"username": unverified_user, "password": unverified_pw})
            if status == 200:
                status, body = c.request("POST", "/accounts/v1/delete", {"password": unverified_pw}, token=session_u["token"])
                checks.record("unverified account deleted (cleanup)", status == 200 and (body or {}).get("deleted") is True, f"status={status} body={excerpt(body)}")

    # --- 4. MCP protocol -----------------------------------------------------
    status, body = c.rpc(token_a, "initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "aift-acceptance"}})
    init_ok = status == 200 and (body or {}).get("result", {}).get("protocolVersion") == "2025-06-18" \
        and body["result"]["serverInfo"]["name"] == "aift-mcp-gateway"
    checks.record("initialize negotiates 2025-06-18", init_ok, f"status={status} body={body}")

    status, body = c.rpc(token_a, "ping")
    checks.record("ping answers {}", status == 200 and (body or {}).get("result") == {}, f"status={status}")

    status, body = c.rpc(token_a, "tools/list")
    tools = (body or {}).get("result", {}).get("tools", [])
    checks.record("tools/list returns the 20 typed tools", status == 200 and len(tools) == 20, f"count={len(tools)}")
    checks.record("tools carry scope annotations", all(t.get("annotations", {}).get("requiredScopes") for t in tools))

    status, body = c.rpc(token_a, "tools/call", {"name": "booksmith.format_c_drive", "arguments": {}})
    checks.record("unknown tool is a -32602 protocol error", status == 400 and (body or {}).get("error", {}).get("code") == -32602, f"status={status} body={body}")

    status, body = c.rpc(token_a, "resources/list")
    checks.record("unsupported method is -32601", status == 400 and (body or {}).get("error", {}).get("code") == -32601, f"body={body}")

    # --- 5. Account A: full authoring lifecycle ------------------------------
    status, book_a, err = c.call_tool(token_a, "booksmith.create_book", {"title": "Acceptance Journey", "description": "A two-account acceptance book."})
    checks.record("A creates a private book", status == 200 and book_a and book_a.get("slug") == "acceptance-journey", f"err={err}")
    book_slug = book_a["slug"]

    status, ch, err = c.call_tool(token_a, "booksmith.create_chapter", {"bookSlug": book_slug, "title": "First Light", "text": "The green now shines.\n\nA second paragraph."})
    checks.record("A creates a chapter", status == 200 and ch and ch.get("chapterSlug") == "first-light", f"err={err}")

    status, got, err = c.call_tool(token_a, "booksmith.get_chapter", {"bookSlug": book_slug, "chapterSlug": "first-light"})
    expected_hash = hashlib.sha256("The green now shines.\n\nA second paragraph.".encode()).hexdigest()
    checks.record("chapter hash matches sha256 of text", status == 200 and got and got.get("hash") == expected_hash and got.get("words") == 7, f"err={err} got={got}")

    status, rev1, err = c.call_tool(token_a, "booksmith.propose_revision", {"bookSlug": book_slug, "chapterSlug": "first-light", "text": "The green now shines brighter.\n\nA second paragraph.", "note": "sharpen"})
    checks.record("A proposes a revision", status == 200 and rev1 and rev1["revision"]["status"] == "proposed" and rev1["revision"]["baseHash"] == expected_hash, f"err={err}")

    status, rev2, err = c.call_tool(token_a, "booksmith.propose_revision", {"bookSlug": book_slug, "chapterSlug": "first-light", "text": "A competing proposal."})
    checks.record("A proposes a competing revision", status == 200 and rev2 and rev2["revision"]["status"] == "proposed", f"err={err}")

    status, accepted, err = c.call_tool(token_a, "booksmith.accept_revision", {"bookSlug": book_slug, "revisionId": rev1["revision"]["id"]})
    checks.record("A accepts revision 1 (author consent)", status == 200 and accepted and accepted["revision"]["status"] == "accepted", f"err={err}")

    status, none, conflict = c.call_tool(token_a, "booksmith.accept_revision", {"bookSlug": book_slug, "revisionId": rev2["revision"]["id"]})
    fresh = conflict.get("current", {}) if isinstance(conflict, dict) else {}
    checks.record("stale revision conflicts with BOOKSMITH_CONFLICT + current", none is None and conflict.get("code") == "BOOKSMITH_CONFLICT"
                  and fresh.get("text") == "The green now shines brighter.\n\nA second paragraph.", f"conflict={conflict}")

    status, review, err = c.call_tool(token_a, "booksmith.review_revision", {"bookSlug": book_slug, "revisionId": rev2["revision"]["id"]})
    checks.record("review reports baseChanged after conflict", status == 200 and review and review["revision"]["baseChanged"] is True, f"err={err}")

    status, reaccepted, err = c.call_tool(token_a, "booksmith.accept_revision", {"bookSlug": book_slug, "revisionId": rev2["revision"]["id"], "expectedBaseHash": review["revision"]["currentHash"]})
    checks.record("A re-accepts with the fresh hash", status == 200 and reaccepted and reaccepted["revision"]["status"] == "accepted", f"err={err}")

    # sources, citations, figures
    status, src, err = c.call_tool(token_a, "booksmith.add_source", {"bookSlug": book_slug, "title": "Canopy study notes", "text": "The regenerative canopy study measured moisture across four seasons."})
    checks.record("A adds a source", status == 200 and src and src["source"]["words"] == 9, f"err={err}")
    status, found, err = c.call_tool(token_a, "booksmith.search_sources", {"q": "canopy"})
    checks.record("A searches sources", status == 200 and found and len(found["results"]) == 1, f"err={err}")
    status, cit, err = c.call_tool(token_a, "booksmith.manage_citations", {"action": "add", "bookSlug": book_slug, "key": "canopy2026", "sourceId": src["source"]["id"]})
    checks.record("A adds a citation", status == 200 and cit and cit["citation"]["key"] == "canopy2026", f"err={err}")
    status, cits, err = c.call_tool(token_a, "booksmith.manage_citations", {"action": "list", "bookSlug": book_slug})
    checks.record("A lists citations", status == 200 and cits and len(cits["citations"]) == 1, f"err={err}")
    status, fig, err = c.call_tool(token_a, "booksmith.prepare_figure", {"bookSlug": book_slug, "caption": "Canopy cross-section", "description": "Ink cross-section with a green heart.", "chapterSlug": "first-light"})
    checks.record("A prepares a figure brief (awaiting image)", status == 200 and fig and fig["figure"]["status"] == "awaiting-image", f"err={err}")
    fig_id = (fig or {}).get("figure", {}).get("id", "")
    status, att, err = c.call_tool(token_a, "booksmith.attach_figure_image", {"bookSlug": book_slug, "figureId": fig_id, "imageBase64": FIXTURE_JPEG_B64})
    img = ((att or {}).get("figure") or {}).get("image") or {}
    checks.record("A attaches an illustration (JPEG validated, sha256 recorded)", status == 200 and att and att["figure"]["status"] == "illustrated"
                  and img.get("width") == 64 and img.get("sha256") == hashlib.sha256(base64.b64decode(FIXTURE_JPEG_B64)).hexdigest(), f"err={err} att={att}")
    status, _, err = c.call_tool(token_a, "booksmith.attach_figure_image", {"bookSlug": book_slug, "figureId": fig_id, "imageBase64": base64.b64encode(b"GIF89a" * 20).decode()})
    checks.record("non-JPEG illustration is rejected", err and err.get("code") == "unsupported_image", f"err={err}")
    status, figs, err = c.call_tool(token_a, "booksmith.list_figures", {"bookSlug": book_slug})
    checks.record("A lists figures with image metadata", status == 200 and figs and len(figs["figures"]) == 1 and figs["figures"][0]["image"], f"err={err}")

    status, cur, err = c.call_tool(token_a, "booksmith.get_chapter", {"bookSlug": book_slug, "chapterSlug": "first-light"})
    status, saved, err = c.call_tool(token_a, "booksmith.save_chapter", {"bookSlug": book_slug, "chapterSlug": "first-light", "text": cur["text"] + "\n\nEdited in the editor.", "expectedHash": cur["hash"]})
    checks.record("A saves an edit with the expected hash", status == 200 and saved and saved["chapter"]["previousHash"] == cur["hash"], f"err={err}")
    status, _, conflict = c.call_tool(token_a, "booksmith.save_chapter", {"bookSlug": book_slug, "chapterSlug": "first-light", "text": "stale", "expectedHash": cur["hash"]})
    checks.record("stale save conflicts with the fresh current record", conflict and conflict.get("code") == "BOOKSMITH_CONFLICT"
                  and conflict.get("current", {}).get("hash") == (saved or {}).get("chapter", {}).get("hash"), f"conflict={conflict}")

    # --- 6. Exports ------------------------------------------------------------
    jpeg_bytes = base64.b64decode(FIXTURE_JPEG_B64)
    for fmt, mime in (("markdown", "text/markdown"), ("epub", "application/epub+zip"), ("docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"), ("pdf", "application/pdf")):
        status, job, err = c.call_tool(token_a, "booksmith.request_export", {"bookSlug": book_slug, "format": fmt})
        ok = status == 200 and job and job["job"]["status"] == "succeeded" and job["job"]["artifact"]["mimeType"] == mime
        checks.record(f"export {fmt} job succeeds", ok, f"err={err}")
        if not ok:
            continue
        status, dl, err = c.call_tool(token_a, "booksmith.download_export", {"jobId": job["job"]["id"]})
        if not (status == 200 and dl and dl["file"]["sha256"] == job["job"]["artifact"]["sha256"]):
            checks.record(f"download {fmt} matches recorded sha256", False, f"err={err}")
            continue
        raw = base64.b64decode(dl["file"]["base64"])
        digest = hashlib.sha256(raw).hexdigest()
        ok = digest == job["job"]["artifact"]["sha256"] and len(raw) == job["job"]["artifact"]["sizeBytes"]
        detail = ""
        if fmt == "pdf":
            txt = raw.decode("latin1")
            m = re.search(r"startxref\n(\d+)\n%%EOF\n?$", txt)
            ok = ok and txt.startswith("%PDF-1.4") and m is not None and txt[int(m.group(1)):int(m.group(1)) + 4] == "xref" \
                and "/Filter /DCTDecode" in txt and jpeg_bytes in raw
            detail = f"pdf bytes={len(raw)} startxref={'ok' if m else 'missing'}"
        elif fmt == "markdown":
            ok = ok and "data:image/jpeg;base64," in raw.decode("utf8")
        if fmt in ("epub", "docx"):
            try:
                zf = zipfile.ZipFile(io.BytesIO(raw))
                bad = zf.testzip()
                ok = ok and bad is None and (fmt != "epub" or zf.namelist()[0] == "mimetype") \
                    and any(zf.read(n) == jpeg_bytes for n in zf.namelist() if n.endswith((".jpg", ".jpeg")))
                detail = f"zip entries={len(zf.namelist())} bad={bad}"
            except Exception as e:  # noqa: BLE001
                ok = False
                detail = f"zip error: {e}"
        checks.record(f"download {fmt} verifies (sha256, size, structure, embedded illustration)", ok, detail)

    # --- 6b. Aetherion conversation and the web app ------------------------------
    def converse(token, message, ctx):
        return c.request("POST", "/aetherion/v1/message", {"message": message, "context": ctx}, token=token)
    status, r = converse(None, "help", {})
    checks.record("Aetherion requires a bearer token (401)", status == 401, f"status={status}")
    ctx = {}
    status, r = converse(token_a, "create a book called Aetherion Notebook", ctx)
    ctx = (r or {}).get("context", {})
    checks.record("Aetherion creates a book via a scoped tool", status == 200 and ctx.get("bookSlug") == "aetherion-notebook"
                  and r["engine"]["llm"] is False and r["actions"] == [{"tool": "booksmith.create_book", "ok": True}], f"status={status} r={r}")
    status, r = converse(token_a, "add a chapter called Opening", ctx)
    status, r = converse(token_a, "write in opening: Aetherion wrote this line with the author.", ctx)
    checks.record("Aetherion writes into a chapter (expected-hash save)", status == 200 and "now has 7 words" in (r or {}).get("reply", ""), f"r={r}")
    status, r = converse(token_a, "export as pdf", ctx)
    checks.record("Aetherion exports a PDF job", status == 200 and (r or {}).get("jobId"), f"r={r}")

    # Hosted drafting (Workers AI): a draft is only a proposal until the author accepts it.
    # Local `wrangler dev` has no Workers AI binding; skip this block there unless
    # the run explicitly requires it (production acceptance uses the workers.dev
    # URL and always runs it).
    localDev = bool(re.match(r"^https?://(?:127\.0\.0\.1|localhost)(?::\d+)?(?:/|$)", args.base))
    hosted = ((health or {}).get("app") or {}).get("aetherionHosted") or {}
    if hosted.get("available") and not (localDev and not args.require_hosted_ai):
        status, before, _ = c.call_tool(token_a, "booksmith.get_chapter", {"bookSlug": ctx.get("bookSlug"), "chapterSlug": "opening"})
        status, r = converse(token_a, "develop opening: continue with two short sentences about a lantern", ctx)
        engine = (r or {}).get("engine") or {}
        drafted = status == 200 and engine.get("llm") is True and engine.get("provider") == "cloudflare-workers-ai" and (r or {}).get("revisionId")
        checks.record("Aetherion drafts with the hosted model (Workers AI) as a proposal", drafted,
                      f"status={status} engine={engine} fallback={(r or {}).get('fallback')} reply={excerpt((r or {}).get('reply'))}")
        if drafted:
            ctx = r.get("context", ctx)
            status, mid, _ = c.call_tool(token_a, "booksmith.get_chapter", {"bookSlug": ctx.get("bookSlug"), "chapterSlug": "opening"})
            checks.record("hosted draft leaves the chapter unchanged until accepted", (mid or {}).get("hash") == (before or {}).get("hash"), f"before={(before or {}).get('hash')} after={(mid or {}).get('hash')}")
            status, r = converse(token_a, "accept the draft", ctx)
            ctx = (r or {}).get("context", ctx)
            status, after, _ = c.call_tool(token_a, "booksmith.get_chapter", {"bookSlug": ctx.get("bookSlug"), "chapterSlug": "opening"})
            checks.record("author accepts the hosted draft", status == 200 and "Accepted" in (r or {}).get("reply", "")
                          and (after or {}).get("hash") != (before or {}).get("hash"), f"reply={excerpt((r or {}).get('reply'))}")
    elif args.require_hosted_ai:
        checks.record("hosted drafting is available (required)", False, f"health.app.aetherionHosted={hosted}")
    else:
        if localDev and not args.require_hosted_ai:
            checks.record("without hosted drafting fallback (local dev has no Workers AI binding; skipped)", True, "local dev AI binding unsupported")
        else:
            status, r = converse(token_a, "develop opening", ctx)
            checks.record("without hosted drafting Aetherion falls back to the scripted path", status == 200 and (r or {}).get("fallback") == "ai_unavailable"
                          and ((r or {}).get("engine") or {}).get("llm") is False, f"status={status} r={excerpt(r)}")
    status, html = None, None
    try:
        with urllib.request.urlopen(urllib.request.Request(c.base + "/", headers={"user-agent": USER_AGENT}), timeout=30) as res:
            status, html, csp = res.status, res.read().decode(), res.headers.get("content-security-policy", "")
    except Exception as e:  # noqa: BLE001
        csp = f"error {e}"
    checks.record("web app is served with a strict CSP", status == 200 and "Booksmith AI" in (html or "") and "script-src 'self'" in csp
                  and "frame-ancestors 'none'" in csp, f"status={status} csp={csp}")

    # --- 7. Cross-tenant isolation ---------------------------------------------
    status, b_books, err = c.call_tool(token_b, "booksmith.list_books", {})
    checks.record("B lists only their own (empty) workspace", status == 200 and b_books and b_books["books"] == [], f"err={err}")
    status, _, err = c.call_tool(token_b, "booksmith.get_figure", {"bookSlug": book_slug, "figureId": fig_id})
    checks.record("B cannot read A's illustration", err and err.get("code") == "book_not_found", f"err={err}")
    status, r = converse(token_b, "list my books", {})
    checks.record("Aetherion for B sees none of A's books", status == 200 and "library is empty" in (r or {}).get("reply", ""), f"r={r}")
    status, _, err = c.call_tool(token_b, "booksmith.get_book", {"bookSlug": book_slug})
    checks.record("B cannot read A's book", err and err.get("code") == "book_not_found", f"err={err}")
    status, _, err = c.call_tool(token_b, "booksmith.accept_revision", {"bookSlug": book_slug, "revisionId": rev1["revision"]["id"]})
    checks.record("B cannot touch A's revisions", err and err.get("code") == "book_not_found", f"err={err}")
    status, _, err = c.call_tool(token_b, "booksmith.search_sources", {"q": "canopy"})
    checks.record("B's source search excludes A's sources", status == 200 and _ == [] or err is None and len(_["results"]) == 0, f"res={_}")
    status, b_book, err = c.call_tool(token_b, "booksmith.create_book", {"title": "B Own Book"})
    checks.record("B creates their own book", status == 200 and b_book and b_book["slug"] == "b-own-book", f"err={err}")

    # --- 8. Token lifecycle: revoke, re-login, delete ---------------------------
    status, body = c.request("POST", "/accounts/v1/logout", {}, token=token_a)
    checks.record("A logs out (token revoked)", status == 200 and (body or {}).get("revoked") is True, f"status={status} body={excerpt(body)}")
    status, body = c.rpc(token_a, "ping")
    checks.record("revoked token is rejected", status == 401 and (body or {}).get("code") == "token_revoked", f"status={status} body={body}")
    status, session_a2 = c.request("POST", "/accounts/v1/login", {"username": user_a, "password": pw_a})
    token_a2 = (session_a2 or {}).get("token") if status == 200 else None
    checks.record("A logs in again with a fresh token", status == 200 and token_a2, f"status={status} body={excerpt(session_a2)}")
    state["token_a"] = token_a2

    if not args.keep_accounts:
        status, body = c.request("POST", "/accounts/v1/delete", {"password": pw_b}, token=token_b)
        if checks.record("B deletes their account (password confirmed)", status == 200 and (body or {}).get("deleted") is True, f"status={status} body={excerpt(body)}"):
            state["cleaned_b"] = True
        status, body = c.rpc(token_b, "ping")
        checks.record("deleted account's token no longer works", status == 401, f"status={status}")
        status, body = c.request("POST", "/accounts/v1/login", {"username": user_b, "password": pw_b})
        checks.record("deleted account cannot log in", status == 401, f"status={status}")
        status, body = c.request("POST", "/accounts/v1/delete", {"password": pw_a}, token=token_a2)
        if checks.record("A deletes their account (cleanup)", status == 200 and (body or {}).get("deleted") is True, f"status={status} body={excerpt(body)}"):
            state["cleaned_a"] = True


if __name__ == "__main__":
    sys.exit(main())
