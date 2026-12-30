"""Offline regression tests for the protected CI acceptance bridge."""
import copy
import contextlib
import io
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

    def test_preflight_configuration_reason_codes_are_safe_and_no_network(self):
        base = {
            "FIAM_INBOX_COMMISSIONED": "verified",
            "FIAM_INBOX_IMAP_HOST": "private-host.invalid",
            "FIAM_INBOX_IMAP_USER": "private-user",
            "FIAM_INBOX_IMAP_PASSWORD": "private-password",
            "FIAM_ACCEPTANCE_ADDRESSES": ",".join(
                f"private-{i}@mail.aifreedomtrust.com" for i in range(6)
            ),
        }
        cases = [
            ({**base, "FIAM_INBOX_COMMISSIONED": ""}, "COMMISSIONING_FLAG_REQUIRED"),
            ({**base, "FIAM_INBOX_IMAP_HOST": ""}, "IMAP_CONFIGURATION_REQUIRED"),
            ({**base, "FIAM_INBOX_IMAP_PASSWORD": ""}, "IMAP_CONFIGURATION_REQUIRED"),
            ({**base, "FIAM_INBOX_IMAP_PORT": "private-invalid-port"}, "IMAP_PORT_INVALID"),
            ({**base, "FIAM_ACCEPTANCE_ADDRESSES": "private@example.test"}, "DEDICATED_ADDRESS_POOL_INVALID"),
        ]
        for env, expected in cases:
            with self.subTest(reason=expected), patch.dict(bridge.os.environ, env, clear=True), \
                    patch.object(bridge, "preflight") as preflight, \
                    patch.object(sys, "argv", ["fiam_inbox_ci.py", "preflight"]), \
                    contextlib.redirect_stderr(io.StringIO()) as stderr:
                self.assertEqual(bridge.main(), 1)
                self.assertEqual(stderr.getvalue().strip(), f"FIAM CI blocked: {expected}")
                preflight.assert_not_called()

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
        with patch.object(bridge.imaplib, "IMAP4_SSL", return_value=client) as connect:
            bridge.preflight("fixture.invalid", "fixture", "fixture", 1993)
            self.assertEqual(connect.call_args.args, ("fixture.invalid", 1993))
            self.assertTrue(connect.call_args.kwargs["ssl_context"].check_hostname)
            self.assertEqual(connect.call_args.kwargs["ssl_context"].verify_mode, bridge.ssl.CERT_REQUIRED)
            client.select.assert_called_once_with("INBOX", readonly=True)
            client.capability.return_value = ("OK", [b"IMAP4rev1"])
            with self.assertRaisesRegex(RuntimeError, "UIDPLUS"):
                bridge.preflight("fixture.invalid", "fixture", "fixture", 1993)
            client.capability.return_value = ("OK", [b"IMAP4rev1 UIDPLUS"])
            client.response.return_value = ("UIDVALIDITY", [None])
            with self.assertRaisesRegex(RuntimeError, "UIDVALIDITY"):
                bridge.preflight("fixture.invalid", "fixture", "fixture", 1993)
        client.uid.assert_not_called()

    def test_port_configuration_defaults_and_rejects_invalid_values(self):
        env = {
            "FIAM_INBOX_COMMISSIONED": "verified",
            "FIAM_INBOX_IMAP_HOST": "fixture.invalid",
            "FIAM_INBOX_IMAP_USER": "fixture",
            "FIAM_INBOX_IMAP_PASSWORD": "fixture",
            "FIAM_ACCEPTANCE_ADDRESSES": ",".join(
                f"fiam-acceptance-{i:02d}@mail.aifreedomtrust.com" for i in range(1, 7)
            ),
        }
        for value, expected in [(None, 993), ("", 993), ("1993", 1993), ("1", 1), ("65535", 65535)]:
            with self.subTest(port=value), patch.dict(bridge.os.environ, env, clear=True):
                if value is not None:
                    bridge.os.environ["FIAM_INBOX_IMAP_PORT"] = value
                self.assertEqual(bridge.config(), ("fixture.invalid", "fixture", "fixture", expected))
        for value in ("0", "-1", "65536", "not-a-port", "1.5"):
            with self.subTest(port=value), patch.dict(bridge.os.environ, {
                **env, "FIAM_INBOX_IMAP_PORT": value,
            }, clear=True):
                with self.assertRaises(ValueError):
                    bridge.config()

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
