"""The /os/ CSP must allow local inference ONLY through the Aetherion gateway on 8796.

Owner direction (t44u, Release Readiness "Desktop gateway security" gate): connect-src
may not list the legacy companion (8794), the legacy llama.cpp server (8080), the
key-protected model server (18080) or any other loopback origin. This checks the
committed _headers file, which Cloudflare Pages serves as-is.
"""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LOOPBACK = re.compile(r"^(?:https?|wss?)://(?:127\.\d+\.\d+\.\d+|localhost|\[::1\]|0\.0\.0\.0)(?::\d+)?/?$", re.I)


def headers_for(path_pattern):
    lines = (ROOT / "_headers").read_text(encoding="utf-8").splitlines()
    out, active = {}, False
    for line in lines:
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        if not line.startswith((" ", "\t")):
            active = line.strip() == path_pattern
            continue
        if active:
            name, _, value = line.strip().partition(":")
            out[name.strip().lower()] = value.strip()
    return out


def directives(csp):
    return {d.split()[0]: d.split()[1:] for d in (x.strip() for x in csp.split(";")) if d}


class OsCspGatewayOnly(unittest.TestCase):
    def setUp(self):
        self.csp = directives(headers_for("/os/*")["content-security-policy"])

    def test_connect_src_loopback_is_exactly_the_gateway(self):
        loop = [s for s in self.csp["connect-src"] if LOOPBACK.match(s)]
        self.assertEqual(loop, ["http://127.0.0.1:8796"])

    def test_legacy_and_internal_ports_absent_everywhere_in_the_policy(self):
        text = headers_for("/os/*")["content-security-policy"]
        for port in ("8794", "8080", "18080", "8787", "8788"):
            self.assertNotRegex(text, rf":{port}\b", port)
        for src in self.csp["connect-src"]:
            self.assertNotIn("*", src)
            self.assertNotIn(src, ("http:", "https:", "ws:", "wss:", "*"))

    def test_no_other_directive_can_reach_loopback(self):
        for name, sources in self.csp.items():
            if name == "connect-src":
                continue
            self.assertFalse([s for s in sources if LOOPBACK.match(s)], name)


if __name__ == "__main__":
    unittest.main()
