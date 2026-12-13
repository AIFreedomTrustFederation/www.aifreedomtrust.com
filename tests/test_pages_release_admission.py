"""Execute the actual Pages workflow admission shell, without credentials or networking."""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
WORKFLOW = ROOT / ".github/workflows/cloudflare-pages-deploy.yml"

class PagesReleaseAdmissionTests(unittest.TestCase):
    def decision(self, event, ref, actor="maintainer", author="maintainer", repo="org/site"):
        source = WORKFLOW.read_text(encoding="utf-8")
        step = source.split("      - name: Decide preview or promotion\n", 1)[1].split("      - name: Upload public-site artifact", 1)[0]
        shell = "\n".join(line[10:] for line in step.split("        run: |\n", 1)[1].splitlines())
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "output"
            env = dict(os.environ, GITHUB_EVENT_NAME=event, GITHUB_REF=ref,
                       GITHUB_ACTOR=actor, PR_AUTHOR=author, PR_HEAD_REPO=repo,
                       GITHUB_REPOSITORY="org/site", COMMIT="a"*40,
                       GITHUB_OUTPUT=str(output))
            result = subprocess.run(["bash", "-c", shell], env=env, capture_output=True, text=True, check=False)
            values = dict(line.split("=", 1) for line in output.read_text().splitlines()) if output.exists() else {}
            return result, values

    def test_main_push_and_dispatch_can_promote(self):
        for event in ("push", "workflow_dispatch"):
            result, values = self.decision(event, "refs/heads/main")
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(values["deploy"], "true")
            self.assertEqual(values["commit"], "a"*40)

    def test_same_repository_human_pr_can_preview(self):
        result, values = self.decision("pull_request", "refs/pull/1/merge")
        self.assertEqual(result.returncode, 0)
        self.assertEqual(values["deploy"], "true")

    def test_dependabot_and_fork_build_without_cloudflare(self):
        for options in ({"actor": "dependabot[bot]"}, {"author": "dependabot[bot]"}, {"repo": "fork/site"}):
            with self.subTest(options=options):
                result, values = self.decision("pull_request", "refs/pull/1/merge", **options)
                self.assertEqual(result.returncode, 0)
                self.assertEqual(values["deploy"], "false")
                self.assertEqual(values["commit"], "a"*40)

    def test_non_main_dispatch_and_unexpected_event_fail_closed(self):
        for event, ref in (("workflow_dispatch", "refs/heads/topic"), ("push", "refs/heads/topic"), ("schedule", "refs/heads/main")):
            result, values = self.decision(event, ref)
            self.assertNotEqual(result.returncode, 0)
            self.assertNotIn("deploy", values)

    def test_production_guards_and_receipt_are_required(self):
        source = WORKFLOW.read_text(encoding="utf-8")
        for job in ("preview-verify", "receipt", "security-gate", "deploy-production", "verify"):
            body = source.split("\n  " + job + ":\n", 1)[1]
            self.assertIn("github.ref == 'refs/heads/main'", body.split("    runs-on:", 1)[0])
        final = source.split("      - name: Upload final receipt\n", 1)[1].split("      - name: Roll back production", 1)[0]
        self.assertIn("if-no-files-found: error", final)
        self.assertNotIn("continue-on-error: true", final)
        self.assertIn("Verify final receipt", source)
        self.assertIn("Roll back production if verification failed", source)
        self.assertIn("Verify release checkout", source)

if __name__ == "__main__":
    unittest.main()
