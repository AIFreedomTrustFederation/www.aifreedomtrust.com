"""Offline regression tests for the protected CI acceptance bridge."""
import copy
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import fiam_inbox_ci as bridge


class InboxCIBridgeTests(unittest.TestCase):
    def setUp(self):
        self.sha = "a" * 40
        self.raw = {
            "mode": "real", "expectedCommit": self.sha, "exitCode": 0,
            "gatewayHealth": {"status": "ok", "sourceCommit": self.sha},
            "adapter": {"mode": "imap", "remaining": 0, "purged": 9, "errors": []},
            "cleanup": {"accounts": "verified", "mail": "purged", "adapterStopped": True},
            "api": {"exitCode": 0, "passed": 86, "failed": 0, "total": 86},
            "browser": {"exitCode": 0, "passed": 63, "failed": 0, "total": 63},
            "private": "do not publish",
        }

    def test_no_commissioning_refuses_before_network(self):
        with patch.dict(bridge.os.environ, {}, clear=True):
            with self.assertRaises(ValueError):
                bridge.config()

    def test_duplicate_or_test_addresses_refused(self):
        with patch.dict(bridge.os.environ, {
            "FIAM_INBOX_COMMISSIONED": "verified", "FIAM_INBOX_IMAP_HOST": "fixture.invalid",
            "FIAM_INBOX_IMAP_USER": "fixture", "FIAM_INBOX_IMAP_PASSWORD": "fixture",
            "FIAM_ACCEPTANCE_ADDRESSES": ",".join(["a@example.test"] * 6),
        }, clear=True):
            with self.assertRaises(ValueError):
                bridge.config()

    def test_preflight_requires_uidplus_and_selected_identity(self):
        client = Mock()
        client.__enter__ = Mock(return_value=client)
        client.__exit__ = Mock(return_value=False)
        client.capability.return_value = ("OK", [b"IMAP4rev1 UIDPLUS"])
        client.select.return_value = ("OK", [b"0"])
        client.response.return_value = ("UIDVALIDITY", [b"123"])
        with patch.object(bridge.imaplib, "IMAP4_SSL", return_value=client):
            bridge.preflight("fixture.invalid", "fixture", "fixture")
            client.select.assert_called_once_with("INBOX", readonly=True)
            client.capability.return_value = ("OK", [b"IMAP4rev1"])
            with self.assertRaisesRegex(RuntimeError, "UIDPLUS"):
                bridge.preflight("fixture.invalid", "fixture", "fixture")
            client.capability.return_value = ("OK", [b"IMAP4rev1 UIDPLUS"])
            client.response.return_value = ("UIDVALIDITY", [None])
            with self.assertRaisesRegex(RuntimeError, "UIDVALIDITY"):
                bridge.preflight("fixture.invalid", "fixture", "fixture")
        client.uid.assert_not_called()

    def test_receipt_allowlist(self):
        result = bridge.verified_receipt(self.raw, self.sha)
        self.assertIsNotNone(result)
        self.assertEqual(result["mailPurged"], 9)
        self.assertNotIn("private", result)
        self.assertNotIn("gatewayHealth", result)

    def test_reject_partial_or_synthetic_receipts(self):
        for path, value in [
            (("mode",), "local"), (("expectedCommit",), "b" * 40),
            (("gatewayHealth", "sourceCommit"), "b" * 40),
            (("adapter", "mode"), "ingest"), (("adapter", "remaining"), 1),
            (("cleanup", "adapterStopped"), False), (("cleanup", "accounts"), "not verified"),
            (("api", "failed"), 1), (("browser", "total"), 62),
            (("exitCode",), 1),
        ]:
            with self.subTest(path=path):
                raw = copy.deepcopy(self.raw)
                if len(path) == 1:
                    raw[path[0]] = value
                else:
                    raw[path[0]][path[1]] = value
                self.assertIsNone(bridge.verified_receipt(raw, self.sha))


if __name__ == "__main__":
    unittest.main()
