import sys
import unittest
from pathlib import Path
from email.message import Message

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from check_cloudflare_hosted import EXPECTED_HEADERS, NoRedirect, ORIGIN, verify


class HostedAcceptanceTests(unittest.TestCase):
    def response(self, status=200, body=b"<html>expected</html>", missing=None,
                 content_type="text/html; charset=utf-8"):
        headers = Message()
        for key, value in EXPECTED_HEADERS.items():
            if key != missing:
                headers[key] = value
        headers["Content-Type"] = content_type
        return lambda url: (status, headers, body)

    def test_matching_response(self):
        self.assertEqual(verify(ORIGIN, b"<html>expected</html>", True, self.response()), [])

    def test_wrong_body(self):
        self.assertTrue(verify(ORIGIN, b"old", True, self.response()))

    def test_missing_header(self):
        self.assertIn("missing or unexpected X-Frame-Options",
                      verify(ORIGIN, b"<html>expected</html>", True,
                             self.response(missing="X-Frame-Options")))

    def test_non_html_and_error_status(self):
        result = verify(ORIGIN, b"<html>expected</html>", True,
                        self.response(status=404, content_type="text/plain"))
        self.assertIn("HTTP 404", result)
        self.assertIn("expected HTML content type", result)

    def test_redirect_rejected(self):
        self.assertIsNone(NoRedirect().redirect_request(None, None, 302, "", {}, "https://example.com"))


if __name__ == "__main__":
    unittest.main()
