"""Run the reviewed-history release fixtures as part of normal offline validation."""
import shutil
import subprocess
import unittest
from pathlib import Path


class MCPReviewedGatewayTests(unittest.TestCase):
    @unittest.skipUnless(shutil.which("jq") and shutil.which("git"), "jq and git required")
    def test_reviewed_history_guard(self):
        root = Path(__file__).resolve().parents[1]
        subprocess.run(["bash", str(root / "tests/test-mcp-reviewed-gateway.sh")],
                       cwd=root, check=True, timeout=60)


if __name__ == "__main__":
    unittest.main()
