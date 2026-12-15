"""Run deployment-boundary fixtures as part of normal offline validation."""
import subprocess
import unittest
from pathlib import Path


class MCPMainFreshnessTests(unittest.TestCase):
    def test_release_guard(self):
        root = Path(__file__).resolve().parents[1]
        subprocess.run(["bash", str(root / "tests/test-mcp-main-freshness.sh")],
                       cwd=root, check=True, timeout=30)


if __name__ == "__main__":
    unittest.main()
