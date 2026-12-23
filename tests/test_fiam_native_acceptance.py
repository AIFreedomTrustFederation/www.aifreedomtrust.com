"""Offline tests for Federation-native inbox acceptance."""
import contextlib
import io
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import fiam_native_acceptance as native

POOL = [f"fiam-acceptance-{i:02d}@mail.aifreedomtrust.com" for i in range(1, 7)]


class NativeAcceptanceTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.password = self.private("password", "fixture-mailbox-value")
        self.addresses = self.private("addresses", "\n".join(POOL))

    def private(self, name, text, mode=0o600):
        path = self.dir / name
        path.write_text(text, encoding="utf-8")
        path.chmod(mode)
        return str(path)

    def call(self, *extra, commissioned=True, **files):
        env = {"FIAM_INBOX_COMMISSIONED": "verified"} if commissioned else {}
        argv = ["preflight", "--imap-user", "fiam-acceptance",
                "--password-file", files.get("password", self.password),
                "--addresses-file", files.get("addresses", self.addresses), *extra]
        out = io.StringIO()
        with patch.dict(os.environ, env, clear=True), patch.object(native.bridge, "preflight") as check, \
                contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            code = native.main(argv)
            self.assertNotIn("FIAM_INBOX_IMAP_PASSWORD", os.environ)
        self.assertNotIn("fixture-mailbox-value", out.getvalue())
        return code, check

    def test_native_mailbox_reaches_the_existing_check(self):
        code, check = self.call()
        self.assertEqual(code, 0)
        check.assert_called_once_with("mail.aifreedomtrust.com", "fiam-acceptance", "fixture-mailbox-value", 993)

    def test_outside_mail_providers_are_refused(self):
        for host in ("imap.gmail.com", "mail.aifreedomtrust.com.example.org", "evilmail.aifreedomtrust.com", "192.0.2.1", ""):
            with self.subTest(host=host):
                code, check = self.call("--imap-host", host)
                self.assertEqual(code, 1)
                check.assert_not_called()

    def test_outside_or_too_few_addresses_are_refused(self):
        for pool in (POOL[:5] + ["tester@gmail.com"], POOL[:5], POOL[:5] + POOL[:1]):
            with self.subTest(pool=pool):
                code, check = self.call(addresses=self.private("other", ",".join(pool)))
                self.assertEqual(code, 1)
                check.assert_not_called()

    def test_commissioning_is_never_assumed(self):
        code, check = self.call(commissioned=False)
        self.assertEqual(code, 1)
        check.assert_not_called()

    def test_exposed_or_linked_password_file_is_refused(self):
        link = self.dir / "link"
        link.symlink_to(self.password)
        for path in (self.private("open", "fixture-mailbox-value", 0o640), str(link), self.private("empty", ""), str(self.dir)):
            with self.subTest(path=path):
                code, check = self.call(password=path)
                self.assertEqual(code, 1)
                check.assert_not_called()


if __name__ == "__main__":
    unittest.main()
