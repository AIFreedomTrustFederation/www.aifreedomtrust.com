"""mcp_acceptance.py must fail with controlled diagnostics, never a traceback.

Regression for commissioning run 48039342568: Cloudflare answered every request
with 403 "error code: 1010" and the script crashed with KeyError: 'token'.
"""
import http.server
import json
import subprocess
import sys
import threading
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts" / "mcp_acceptance.py"


def serve(handler_cls):
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler_cls)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


class Blocked(http.server.BaseHTTPRequestHandler):
    """Behaves like the Cloudflare edge rejecting the client (error 1010)."""

    seen_agents = []

    def _deny(self):
        Blocked.seen_agents.append(self.headers.get("user-agent", ""))
        length = int(self.headers.get("content-length") or 0)
        if length:
            self.rfile.read(length)
        body = b"error code: 1010\n"
        self.send_response(403)
        self.send_header("content-type", "text/plain")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    do_GET = do_POST = _deny

    def log_message(self, *args):
        pass


class RegisterOnly(http.server.BaseHTTPRequestHandler):
    """Email registration and verification work but login answers 429."""

    messages = []

    def _json(self, status, obj):
        body = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/messages":
            self._json(200, self.messages)
            return
        self._json(200, {"status": "ok", "service": "aift-mcp-gateway", "sourceCommit": "a" * 40})

    def do_POST(self):
        length = int(self.headers.get("content-length") or 0)
        payload = json.loads(self.rfile.read(length) or b"{}")
        if self.path == "/accounts/v1/register":
            self.messages.append({"to": payload["email"], "subject": "Verify email", "text": "https://example.test/#verify-email=fixture-token"})
            self._json(202, {"status": "pending_verification"})
        elif self.path == "/accounts/v1/verify-email":
            self._json(200, {"verified": True})
        elif self.path == "/accounts/v1/login":
            self._json(429, {"error": "rate_limited", "token": "must-not-be-printed"})
        else:
            self._json(401, {"code": "unauthorized"})

    def log_message(self, *args):
        pass


def run_script(base, *extra):
    return subprocess.run([sys.executable, str(SCRIPT), "--base", base, *extra],
                          capture_output=True, text=True, timeout=60)


class AcceptanceDiagnostics(unittest.TestCase):
    def test_edge_rejection_is_a_controlled_failure(self):
        server = serve(Blocked)
        try:
            base = f"http://127.0.0.1:{server.server_port}"
            res = run_script(base, "--email-capture", base, "--allow-local", "--expect-commit", "b" * 40)
        finally:
            server.shutdown()
            server.server_close()
        self.assertEqual(res.returncode, 1)
        self.assertNotIn("Traceback", res.stderr + res.stdout)
        self.assertIn("ACCEPTANCE FAILED", res.stderr)
        self.assertIn("[FAIL] stopped: account A registers failed", res.stdout)
        self.assertIn("status=403", res.stdout)
        self.assertIn("error code: 1010", res.stdout)
        self.assertTrue(Blocked.seen_agents)
        self.assertTrue(all(ua.startswith("aift-mcp-acceptance/") for ua in Blocked.seen_agents), Blocked.seen_agents)

    def test_rejected_login_names_the_step_and_redacts_tokens(self):
        RegisterOnly.messages = []
        server = serve(RegisterOnly)
        try:
            base = f"http://127.0.0.1:{server.server_port}"
            res = run_script(base, "--email-capture", base, "--allow-local")
        finally:
            server.shutdown()
            server.server_close()
        self.assertEqual(res.returncode, 1)
        self.assertNotIn("Traceback", res.stderr + res.stdout)
        self.assertIn("[FAIL] stopped: account A login failed", res.stdout)
        self.assertIn("status=429", res.stdout)
        self.assertIn("rate_limited", res.stdout)
        self.assertNotIn("must-not-be-printed", res.stdout + res.stderr)


    def test_missing_capture_fails_closed(self):
        server = serve(RegisterOnly)
        try:
            res = run_script(f"http://127.0.0.1:{server.server_port}")
        finally:
            server.shutdown()
            server.server_close()
        self.assertEqual(res.returncode, 1)
        self.assertIn("FIAM-03 email acceptance requires --email-inbox <url> (or local --email-capture)", res.stdout)
        self.assertIn("[FAIL] stopped: email inbox failed", res.stdout)
        self.assertNotIn("Traceback", res.stderr + res.stdout)


if __name__ == "__main__":
    unittest.main()
