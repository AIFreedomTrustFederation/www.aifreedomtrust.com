import importlib.util
import json
import os
import subprocess
import sys
import time
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch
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


def load_adapter():
    spec = importlib.util.spec_from_file_location("fiam_real_inbox", ADAPTER)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class ImapConnectionTest(unittest.TestCase):
    def setUp(self):
        self.adapter = load_adapter()
        self.store = self.adapter.MessageStore(["a@example.test", "b@example.test"], "imap", "fixture")
        self.cfg = SimpleNamespace(imap_ssl=True, imap_insecure=False, imap_host="example.test", imap_port=993, imap_user="fixture", imap_password="fixture", imap_mailbox="INBOX")
        self.client = Mock()
        self.client.select.return_value = ("OK", [b"2"])
        self.client.response.return_value = ("UIDVALIDITY", [b"123"])
        def uid(command, *args):
            if command.lower() != "search":
                raise AssertionError("unsupported UID command")
            return "OK", [b"4 9"]
        self.client.uid.side_effect = uid

    def test_connect_reads_uidvalidity_from_select(self):
        source = self.adapter.ImapSource(self.store, self.cfg)
        with patch.object(self.adapter.imaplib, "IMAP4_SSL", return_value=self.client):
            source.connect()
        self.client.response.assert_called_once_with("UIDVALIDITY")
        self.client.uid.assert_called_once_with("search", None, "ALL")
        self.assertEqual(self.store.uid_validity, 123)
        self.assertEqual(self.store.max_uid, 9)

    def test_missing_uidvalidity_fails_closed(self):
        self.client.response.return_value = ("UIDVALIDITY", [None])
        with patch.object(self.adapter.imaplib, "IMAP4_SSL", return_value=self.client):
            with self.assertRaisesRegex(RuntimeError, "UIDVALIDITY"):
                self.adapter.ImapSource(self.store, self.cfg).connect()
        self.client.uid.assert_not_called()

    def test_start_does_not_reconnect(self):
        source = self.adapter.ImapSource(self.store, self.cfg)
        source.imap = self.client
        with patch.object(source, "connect") as connect, patch.object(self.adapter.threading, "Thread"):
            source.start()
        connect.assert_not_called()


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

    def test_address_validation_is_bounded_and_rejects_empty_labels(self):
        for module in (self.orchestrator, load_adapter()):
            for valid in ("a+b@example.test", " A@EXAMPLE.TEST "):
                self.assertTrue(module.valid_address(valid))
            for invalid in ("a@a..test", "a@.test", "a@a.test.", "a@a", "a@b.test@c", "a @b.test", "a@" + "x." * 120000 + "@"):
                self.assertFalse(module.valid_address(invalid))
        self.assertEqual(self.orchestrator.sanitize("a@" + "x." * 120000 + "@"), "[redacted-email]")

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
