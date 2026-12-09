import importlib.util
import json
import os
import subprocess
import sys
import time
import unittest
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ORCHESTRATOR = ROOT / "scripts" / "production_inbox_acceptance.py"
ADAPTER = ROOT / "scripts" / "real_inbox_adapter.py"


def load_orchestrator():
    spec = importlib.util.spec_from_file_location("fiam_production_inbox", ORCHESTRATOR)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class PureFunctionsTest(unittest.TestCase):
    def setUp(self):
        self.orchestrator = load_orchestrator()

    def test_sanitize_redacts_links_emails_and_passwords(self):
        text = (
            "Open https://booksmith.example.test/login#verify-email=fixture-secret "
            "to user@example.com in "
            '{"password":"hunter2","token":"bearer-token-value"}'
        )
        cleaned = self.orchestrator.sanitize(text)
        self.assertNotIn("fixture-secret", cleaned)
        self.assertNotIn("user@example.com", cleaned)
        self.assertNotIn("hunter2", cleaned)
        self.assertNotIn("bearer-token-value", cleaned)
        self.assertIn("#<redacted>", cleaned)
        self.assertIn("[redacted-email]", cleaned)
        self.assertIn("[redacted]", cleaned)

    def test_parse_counts_reads_json_summary(self):
        output = '{"passed": 3, "failed": 0, "total": 3}\n[INFO] done\n'
        self.assertEqual(self.orchestrator.parse_counts(output), (3, 0, 3))

    def test_parse_counts_falls_back_to_markers(self):
        output = "[PASS] one\n[PASS] two\n[FAIL] three\n"
        self.assertEqual(self.orchestrator.parse_counts(output), (2, 1, 3))

    def test_cleanup_verified_requires_both_scripts_checks(self):
        api_log = "[PASS] B deletes their account (password confirmed)\n[PASS] A deletes their account (cleanup)\n"
        browser_log = "[PASS] cleanup: account-a deleted\n[PASS] cleanup: account-b deleted\n"
        self.assertTrue(self.orchestrator.cleanup_verified(api_log, browser_log))
        self.assertFalse(self.orchestrator.cleanup_verified(api_log, "[PASS] cleanup: account-a deleted\n"))
        self.assertFalse(self.orchestrator.cleanup_verified("[PASS] B deletes their account (password confirmed)\n", browser_log))


class AdapterIngestTest(unittest.TestCase):
    def test_ingest_roundtrip_and_purge(self):
        token = "local-test-token-" + "0123456789abcdef" * 2
        address_a = f"acceptance-{os.getpid()}-a@example.test"
        address_b = f"acceptance-{os.getpid()}-b@example.test"
        process = subprocess.Popen(
            [
                sys.executable, str(ADAPTER),
                "--mode", "ingest",
                "--address", address_a,
                "--address", address_b,
                "--token", token,
                "--host", "127.0.0.1",
                "--port", "0",
                "--poll-seconds", "0.2",
                "--allow-local",
            ],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )
        try:
            ready = None
            deadline = time.time() + 10
            while time.time() < deadline:
                line = process.stdout.readline()
                if not line:
                    self.fail("adapter exited before READY")
                if line.startswith("READY "):
                    ready = line.strip().split(" ", 1)[1].rstrip("/")
                    break
                if process.poll() is not None:
                    self.fail(f"adapter exited early: {line!r}")
            self.assertIsNotNone(ready, "adapter did not print READY")

            def request(path, payload=None, method="GET"):
                data = None if payload is None else json.dumps(payload).encode()
                request = urllib.request.Request(
                    ready + path,
                    data=data,
                    method=method,
                    headers={"content-type": "application/json", "authorization": f"Bearer {token}"},
                )
                with urllib.request.urlopen(request, timeout=5) as response:
                    raw = response.read().decode()
                    return response.status, (json.loads(raw) if raw else None)

            status, _ = request("/capture", {"to": address_a, "subject": "Verify", "text": "Open https://example.test/login#verify-email=fixture-token"}, method="POST")
            self.assertEqual(status, 202)
            status, messages = request("/messages")
            self.assertEqual(status, 200)
            self.assertEqual(len(messages), 1)
            self.assertEqual(messages[0]["to"], address_a)
            self.assertIn("fixture-token", messages[0]["text"])
            status, purge = request("/purge", method="POST")
            self.assertEqual(status, 200)
            self.assertEqual(purge["purged"], 1)
            self.assertEqual(purge["remaining"], 0)
            status, messages = request("/messages")
            self.assertEqual(messages, [])
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()


if __name__ == "__main__":
    unittest.main()
