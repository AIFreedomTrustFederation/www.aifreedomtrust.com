"""Offline credential setup tests; use only synthetic values and temporary HOME."""
import os
import pathlib
import pty
import select
import stat
import subprocess
import tempfile
import time
import unittest

SCRIPT = pathlib.Path(__file__).with_name("save-cloudflare-token.sh")
VALUE = "synthetic_test_value_" + "x" * 24

class CredentialSetupTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.home = pathlib.Path(self.temp.name)
        self.env = dict(os.environ, HOME=str(self.home))
        self.path = self.home / ".config/aift/cloudflare-deploy.token"

    def run_script(self):
        return subprocess.run(["bash", str(SCRIPT)], input="", text=True,
                              capture_output=True, env=self.env, timeout=5)

    def test_existing_private_file_is_reused_without_prompt(self):
        self.path.parent.mkdir(parents=True, mode=0o700)
        self.path.write_text(VALUE)
        self.path.chmod(0o600)
        r = self.run_script()
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("no token prompt", r.stdout)
        self.assertNotIn(VALUE, r.stdout + r.stderr)
        self.assertEqual(self.path.read_text(), VALUE)
        self.path.chmod(0o644)
        self.assertNotEqual(self.run_script().returncode, 0)

    def test_interactive_hidden_prompt_and_mode(self):
        master, slave = pty.openpty()
        proc = subprocess.Popen(["bash", str(SCRIPT)], stdin=slave, stdout=slave,
                                stderr=slave, env=self.env)
        os.close(slave)
        out = b""
        try:
            deadline = time.monotonic() + 8
            while b"token (hidden): " not in out and time.monotonic() < deadline:
                if select.select([master], [], [], 0.2)[0]:
                    try: out += os.read(master, 4096)
                    except OSError: break
            self.assertIn(b"token (hidden): ", out)
            os.write(master, (VALUE + "\n").encode())
            self.assertEqual(proc.wait(timeout=5), 0)
            while select.select([master], [], [], 0.1)[0]:
                try: out += os.read(master, 4096)
                except OSError: break
            self.assertNotIn(VALUE.encode(), out)
            self.assertEqual(self.path.read_text(), VALUE)
            self.assertEqual(stat.S_IMODE(self.path.stat().st_mode), 0o600)
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait()
            os.close(master)

if __name__ == "__main__":
    unittest.main()
