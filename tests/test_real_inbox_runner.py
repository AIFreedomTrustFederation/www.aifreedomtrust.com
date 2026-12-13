import importlib.util
import json
import os
import subprocess
import sys
import time
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch, call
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
        self.client.capability.return_value = ("OK", [b"IMAP4rev1 UIDPLUS"])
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


class ImapScopedCleanupTest(unittest.TestCase):
    def setUp(self):
        self.adapter = load_adapter()
        self.store = self.adapter.MessageStore(["a@example.test", "b@example.test"], "imap", "fixture")
        self.store.uid_validity = 123
        self.store.add(8, 123, "a@example.test", "fixture", "body", "date")
        self.store.add(11, 123, "a@example.test", "fixture", "body", "date")
        self.store.add(12, 123, "b@example.test", "fixture", "body", "date")
        self.source = self.adapter.ImapSource(self.store, SimpleNamespace(imap_mailbox="INBOX"))
        self.client = self.source.imap = Mock()
        self.client.capability.return_value = ("OK", [b"IMAP4rev1 UIDPLUS"])
        self.client.status.return_value = ("OK", [b"INBOX (UIDVALIDITY 123)"])
        self.client.uid.side_effect = [("OK", [None]), ("OK", [None]), ("OK", [b""])]

    def test_only_selected_uids_are_expunged_and_verified(self):
        self.assertEqual(self.source.purge(["a@example.test"]), (2, []))
        self.assertEqual(self.client.uid.call_args_list, [
            call("store", "8,11", "+FLAGS.SILENT", "(\\Deleted)"),
            call("expunge", "8,11"),
            call("search", None, "UID", "8,11"),
        ])
        self.client.expunge.assert_not_called()
        self.assertEqual([message["uid"] for message in self.store.snapshot()], [12])

    def test_uidplus_missing_fails_before_mutation(self):
        self.client.capability.return_value = ("OK", [b"IMAP4rev1"])
        self.assertTrue(self.source.purge(["a@example.test"])[1])
        self.client.uid.assert_not_called()
        self.assertEqual(len(self.store.snapshot()), 3)

    def test_uidvalidity_change_fails_before_mutation(self):
        self.client.status.return_value = ("OK", [b"INBOX (UIDVALIDITY 456)"])
        self.assertTrue(self.source.purge(["a@example.test"])[1])
        self.client.uid.assert_not_called()
        self.assertEqual(len(self.store.snapshot()), 3)

    def test_epoch_change_after_store_prevents_expunge(self):
        self.client.status.side_effect = [("OK", [b"INBOX (UIDVALIDITY 123)"]), ("OK", [b"INBOX (UIDVALIDITY 456)"])]
        self.assertTrue(self.source.purge(["a@example.test"])[1])
        self.assertEqual(self.client.uid.call_count, 1)
        self.client.expunge.assert_not_called()

    def test_non_ok_or_residual_uid_cannot_clear_store(self):
        for responses, calls in [
            ([("NO", [None])], 1),
            ([("OK", [None]), ("NO", [None])], 2),
            ([("OK", [None]), ("OK", [None]), ("OK", [b"11"])], 3),
        ]:
            with self.subTest(responses=responses):
                self.client.uid.reset_mock()
                self.client.uid.side_effect = responses
                count, errors = self.source.purge(["a@example.test"])
                self.assertEqual(count, 0)
                self.assertTrue(errors)
                self.assertEqual(self.client.uid.call_count, calls)
                self.assertEqual(len(self.store.snapshot()), 3)
        self.client.expunge.assert_not_called()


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

    def test_adapter_ready_requires_complete_loopback_line_and_expected_port(self):
        process = Mock()
        process.poll.return_value = None
        with tempfile.TemporaryDirectory() as tmp:
            log = Path(tmp) / "adapter.log"
            log.write_text("READY http://127.0.0.1:8788\n")
            self.assertEqual(self.orchestrator.wait_adapter_ready(process, log, 8788, 0.2), "http://127.0.0.1:8788")
            for value in ("READY http://example.test:8788\n", "READY http://127.0.0.1:8789\n"):
                log.write_text(value)
                with self.assertRaises(RuntimeError):
                    self.orchestrator.wait_adapter_ready(process, log, 8788, 0.2)
            log.write_text("READY http://127.0.0.1:8788")
            with self.assertRaisesRegex(RuntimeError, "deadline"):
                self.orchestrator.wait_adapter_ready(process, log, 8788, 0.01)
            log.write_text("x" * 65537)
            with self.assertRaisesRegex(RuntimeError, "limit"):
                self.orchestrator.wait_adapter_ready(process, log, 8788, 0.2)

    def test_purge_receipt_rejects_incomplete_or_failed_cleanup(self):
        self.assertTrue(self.orchestrator.purge_verified(200, {"purged": 9, "remaining": 0, "errors": []}))
        for body in ({"purged": 0, "remaining": 1, "errors": []},
                     {"purged": 0, "remaining": 0, "errors": ["failed"]},
                     {"purged": 0, "remaining": 0},
                     {"purged": True, "remaining": 0, "errors": []},
                     {"purged": 9, "remaining": False, "errors": []}):
            self.assertFalse(self.orchestrator.purge_verified(200, body))
        self.assertFalse(self.orchestrator.purge_verified(500, {"purged": 9, "remaining": 0, "errors": []}))

    def test_adapter_scope_requires_exact_digests_not_just_count(self):
        addresses = ["a@example.test", "b@example.test"]
        health = {"addressCount": 2, "addressDigests": sorted(self.orchestrator.address_digest(a) for a in addresses)}
        self.assertTrue(self.orchestrator.adapter_scope_verified(health, addresses))
        health["addressDigests"][0] = "0000000000000000"
        self.assertFalse(self.orchestrator.adapter_scope_verified(health, addresses))
        self.assertFalse(self.orchestrator.adapter_scope_verified({"addressCount": 2}, addresses))

    def test_bearer_requests_refuse_non_loopback_and_redirects(self):
        for url in ("http://example.test:8788/health", "http://127.0.0.1@example.test:8788/health",
                    "http://127.0.0.1:8788/health?x=1", "https://127.0.0.1:8788/health"):
            with self.assertRaises(RuntimeError):
                self.orchestrator.http_json(url, "fixture")
        self.assertTrue(self.orchestrator.loopback_adapter_url("http://127.0.0.1:8788/health"))
        with self.assertRaisesRegex(RuntimeError, "redirect refused"):
            self.orchestrator.RefuseRedirect().redirect_request(None, None, 302, "", {}, "http://example.test")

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
