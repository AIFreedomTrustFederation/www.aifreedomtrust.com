"""Offline tests for .github/workflows/dependabot-automerge.yml.

The auto-merge job only does real work when Dependabot opens a minor or patch
GitHub Actions update, which can be weeks apart. These tests run each step's
shell script exactly as written in the workflow, against a fake `gh` that
serves fixture API responses, so the merge path is exercised on every change.

They also guard every workflow against the two things that made runs fail at
startup in December 2026: the `pull_request_target` trigger, which GitHub
restricts on public repositories by default, and actions that the repository's
Actions policy does not allow (only actions owned by the organization or
created by GitHub may be used).
"""

import json
import os
import re
import shutil
import subprocess
import tempfile
import textwrap
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WORKFLOWS = ROOT / ".github" / "workflows"
AUTOMERGE = WORKFLOWS / "dependabot-automerge.yml"

REPO = "AIFreedomTrustFederation/www.aifreedomtrust.com"
PR = "321"
SHA = "a" * 40
MERGED = "b" * 40
ALLOWED_ACTION_OWNERS = ("actions/", "github/", "AIFreedomTrustFederation/")

FAKE_GH = r'''#!/usr/bin/env python3
import json, os, re, subprocess, sys
d = os.environ["FAKE_DIR"]
args = sys.argv[1:]
with open(os.path.join(d, "calls.log"), "a") as log:
    log.write(json.dumps(args) + "\n")

def fixture(name):
    path = os.path.join(d, name)
    if not os.path.exists(path):
        sys.stderr.write("fake gh: no fixture " + name + "\n")
        sys.exit(1)
    return open(path).read()

def exit_code(name):
    path = os.path.join(d, name)
    return int(open(path).read()) if os.path.exists(path) else 0

if args[:2] == ["pr", "merge"]:
    sys.exit(exit_code("merge_exit"))
if args[:2] == ["workflow", "run"]:
    sys.exit(exit_code("dispatch_exit"))
if args and args[0] == "api":
    jq = None
    rest = []
    i = 1
    while i < len(args):
        if args[i] == "--jq":
            jq = args[i + 1]
            i += 2
            continue
        if not args[i].startswith("-"):
            rest.append(args[i])
        i += 1
    path = rest[0]
    if re.search(r"/pulls/\d+/commits", path):
        data = fixture("commits.json")
    elif "/check-runs" in path:
        data = fixture("check_runs.json")
    elif "/statuses" in path:
        data = fixture("statuses.json")
    elif "/compare/" in path:
        data = fixture("compare.json")
    elif re.search(r"/pulls/\d+$", path):
        data = fixture("pr.json")
    else:
        sys.stderr.write("fake gh: unexpected path " + path + "\n")
        sys.exit(1)
    if jq is not None:
        data = subprocess.run(["jq", "-r", jq], input=data, capture_output=True,
                              text=True, check=True).stdout
    sys.stdout.write(data)
    sys.exit(0)
sys.stderr.write("fake gh: unexpected command " + " ".join(args) + "\n")
sys.exit(1)
'''


def step_script(name):
    """Return the `run:` script of the automerge step with this exact name."""
    lines = AUTOMERGE.read_text().splitlines()
    start = None
    for i, line in enumerate(lines):
        if re.fullmatch(r"\s*- name: " + re.escape(name), line):
            start = i
            break
    if start is None:
        raise AssertionError("step not found: " + name)
    step_indent = len(lines[start]) - len(lines[start].lstrip()) + 2
    for j in range(start + 1, len(lines)):
        line = lines[j]
        indent = len(line) - len(line.lstrip())
        if line.strip() and indent < step_indent:
            break
        if line.strip() == "run: |" and indent == step_indent:
            body = []
            for k in range(j + 1, len(lines)):
                nxt = lines[k]
                if nxt.strip() and len(nxt) - len(nxt.lstrip()) <= indent:
                    break
                body.append(nxt)
            return textwrap.dedent("\n".join(body)) + "\n"
        m = re.fullmatch(r"\s*run: (.+)", line)
        if m and indent == step_indent:
            return m.group(1) + "\n"
    raise AssertionError("no run script in step: " + name)


def dependabot_message(*update_types):
    deps = "".join(
        f"- dependency-name: actions/dep-{n}\n"
        f"  dependency-version: 1.{n}.0\n"
        f"  dependency-type: direct:production\n"
        f"  update-type: {t}\n"
        f"  dependency-group: github-actions-minor-and-patch\n"
        for n, t in enumerate(update_types)
    )
    return ("chore(deps): bump actions/dep-0\n\nBumps actions/dep-0.\n\n---\n"
            "updated-dependencies:\n" + deps + "...\n\n"
            "Signed-off-by: dependabot[bot] <support@github.com>\n")


def commit(message, sha=SHA, author="dependabot[bot]", verified=True):
    return {"sha": sha, "author": {"login": author},
            "commit": {"message": message, "verification": {"verified": verified}}}


def pr(sha=SHA, state="open", merged=False, merge_commit=None, draft=False,
       user="dependabot[bot]", base="main", fork=False):
    full = REPO if not fork else "someone/fork"
    return {"state": state, "draft": draft, "merged": merged,
            "merge_commit_sha": merge_commit, "user": {"login": user},
            "head": {"sha": sha, "repo": {"full_name": full}},
            "base": {"ref": base, "repo": {"full_name": REPO}}}


def run(name, status, conclusion="success"):
    return {"name": name, "status": status, "conclusion": conclusion}


REQUIRED_GREEN = [run("validate", "completed"), run("acceptance", "completed"),
                  run("Build and stage release", "completed"),
                  run("CodeQL", "completed", "neutral"),
                  run("Security gate", "completed", "skipped"),
                  run("automerge", "in_progress", None)]


class StepHarness(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="automerge-test-"))
        self.addCleanup(shutil.rmtree, self.tmp)
        self.fake = self.tmp / "fixtures"
        self.fake.mkdir()
        bin_dir = self.tmp / "bin"
        bin_dir.mkdir()
        gh = bin_dir / "gh"
        gh.write_text(FAKE_GH)
        gh.chmod(0o755)
        sleep = bin_dir / "sleep"
        sleep.write_text("#!/bin/sh\nexit 0\n")
        sleep.chmod(0o755)
        self.path = f"{bin_dir}{os.pathsep}{os.environ['PATH']}"

    def fixture(self, name, value):
        text = value if isinstance(value, str) else json.dumps(value)
        (self.fake / name).write_text(text)

    def calls(self):
        log = self.fake / "calls.log"
        if not log.exists():
            return []
        return [json.loads(line) for line in log.read_text().splitlines()]

    def run_step(self, name, **env):
        output = self.tmp / "github_output"
        output.write_text("")
        full_env = dict(os.environ, PATH=self.path, FAKE_DIR=str(self.fake),
                        GITHUB_REPOSITORY=REPO, GITHUB_OUTPUT=str(output),
                        GH_TOKEN="fixture", PR=PR, SHA=SHA, **env)
        proc = subprocess.run(["bash", "-e", "-c", step_script(name)], env=full_env,
                              capture_output=True, text=True, timeout=60)
        outputs = dict(line.split("=", 1) for line in output.read_text().splitlines()
                       if "=" in line)
        return proc, outputs


class ClassifyStep(StepHarness):
    STEP = "Classify update from Dependabot's signed commit"

    def eligible(self, commits):
        self.fixture("commits.json", commits)
        proc, outputs = self.run_step(self.STEP)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        return outputs.get("eligible")

    def test_minor_is_eligible(self):
        self.assertEqual(self.eligible([commit(dependabot_message("version-update:semver-minor"))]), "true")

    def test_patch_is_eligible(self):
        self.assertEqual(self.eligible([commit(dependabot_message("version-update:semver-patch"))]), "true")

    def test_grouped_minor_and_patch_is_eligible(self):
        msg = dependabot_message("version-update:semver-minor", "version-update:semver-patch")
        self.assertEqual(self.eligible([commit(msg)]), "true")

    def test_major_is_left_for_review(self):
        self.assertEqual(self.eligible([commit(dependabot_message("version-update:semver-major"))]), "false")

    def test_group_containing_a_major_is_left_for_review(self):
        msg = dependabot_message("version-update:semver-patch", "version-update:semver-major")
        self.assertEqual(self.eligible([commit(msg)]), "false")

    def test_missing_metadata_is_left_for_review(self):
        self.assertEqual(self.eligible([commit("chore(deps): bump something\n")]), "false")

    def test_dependency_without_update_type_is_left_for_review(self):
        msg = dependabot_message("version-update:semver-minor").replace(
            "  update-type: version-update:semver-minor\n", "")
        self.assertEqual(self.eligible([commit(msg)]), "false")

    def test_unverified_commit_is_rejected(self):
        msg = dependabot_message("version-update:semver-minor")
        self.assertEqual(self.eligible([commit(msg, verified=False)]), "false")

    def test_commit_by_someone_else_is_rejected(self):
        msg = dependabot_message("version-update:semver-minor")
        self.assertEqual(self.eligible([commit(msg, author="someone")]), "false")

    def test_extra_commit_on_the_branch_is_rejected(self):
        msg = dependabot_message("version-update:semver-minor")
        self.assertEqual(self.eligible([commit(msg, sha="c" * 40), commit(msg)]), "false")

    def test_head_moved_is_rejected(self):
        msg = dependabot_message("version-update:semver-minor")
        self.assertEqual(self.eligible([commit(msg, sha="c" * 40)]), "false")

    def test_crlf_message_still_parses(self):
        msg = dependabot_message("version-update:semver-patch").replace("\n", "\r\n")
        self.assertEqual(self.eligible([commit(msg)]), "true")


class WaitStep(StepHarness):
    STEP = "Wait for complete exact-head checks"

    def wait(self, runs, statuses=(), pull=None):
        self.fixture("pr.json", pull or pr())
        self.fixture("check_runs.json", [{"check_runs": list(runs)}])
        self.fixture("statuses.json", [list(statuses)])
        proc, _ = self.run_step(self.STEP)
        return proc

    def test_required_checks_green_passes(self):
        proc = self.wait(REQUIRED_GREEN)
        self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)

    def test_green_commit_status_passes(self):
        proc = self.wait(REQUIRED_GREEN, [{"id": 1, "context": "ci/x", "state": "success"}])
        self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)

    def test_failed_check_stops(self):
        proc = self.wait(REQUIRED_GREEN + [run("Browser acceptance", "completed", "failure")])
        self.assertNotEqual(proc.returncode, 0)
        self.assertIn("A check failed", proc.stdout)

    def test_failed_commit_status_stops(self):
        proc = self.wait(REQUIRED_GREEN, [{"id": 1, "context": "ci/x", "state": "failure"}])
        self.assertNotEqual(proc.returncode, 0)
        self.assertIn("A commit status failed", proc.stdout)

    def test_newest_status_per_context_wins(self):
        statuses = [{"id": 1, "context": "ci/x", "state": "failure"},
                    {"id": 2, "context": "ci/x", "state": "success"}]
        proc = self.wait(REQUIRED_GREEN, statuses)
        self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)

    def test_missing_required_check_times_out(self):
        runs = [r for r in REQUIRED_GREEN if r["name"] != "acceptance"]
        proc = self.wait(runs)
        self.assertNotEqual(proc.returncode, 0)
        self.assertIn("did not finish successfully in time", proc.stdout)

    def test_similar_name_does_not_count_as_required_check(self):
        runs = [r for r in REQUIRED_GREEN if r["name"] != "validate"]
        runs.append(run("pre-validate", "completed"))
        proc = self.wait(runs)
        self.assertNotEqual(proc.returncode, 0)

    def test_pending_check_never_passes(self):
        proc = self.wait(REQUIRED_GREEN + [run("Browser acceptance", "in_progress", None)])
        self.assertNotEqual(proc.returncode, 0)

    def test_moved_head_stops(self):
        proc = self.wait(REQUIRED_GREEN, pull=pr(sha="c" * 40))
        self.assertNotEqual(proc.returncode, 0)

    def test_closed_pr_stops(self):
        proc = self.wait(REQUIRED_GREEN, pull=pr(state="closed"))
        self.assertNotEqual(proc.returncode, 0)

    def test_draft_pr_stops(self):
        proc = self.wait(REQUIRED_GREEN, pull=pr(draft=True))
        self.assertNotEqual(proc.returncode, 0)

    def test_fork_pr_stops(self):
        proc = self.wait(REQUIRED_GREEN, pull=pr(fork=True))
        self.assertNotEqual(proc.returncode, 0)


class MergeStep(StepHarness):
    STEP = "Merge exact accepted head"

    def test_merge_records_merge_commit(self):
        self.fixture("pr.json", pr(state="closed", merged=True, merge_commit=MERGED))
        proc, outputs = self.run_step(self.STEP)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(outputs.get("commit"), MERGED)
        merge = [c for c in self.calls() if c[:2] == ["pr", "merge"]]
        self.assertEqual(merge, [["pr", "merge", PR, "--repo", REPO, "--squash",
                                  "--match-head-commit", SHA]])

    def test_refused_merge_fails(self):
        self.fixture("merge_exit", "1")
        proc, outputs = self.run_step(self.STEP)
        self.assertNotEqual(proc.returncode, 0)
        self.assertNotIn("commit", outputs)

    def test_unconfirmed_merge_records_nothing(self):
        self.fixture("pr.json", pr(merged=False))
        proc, outputs = self.run_step(self.STEP)
        self.assertNotEqual(proc.returncode, 0)
        self.assertNotIn("commit", outputs)


class DispatchStep(StepHarness):
    STEP = "Dispatch protected main release for confirmed bot merge"

    def dispatch(self, status):
        self.fixture("compare.json", {"status": status})
        proc, _ = self.run_step(self.STEP, MERGED_SHA=MERGED)
        sent = [c for c in self.calls() if c[:2] == ["workflow", "run"]]
        return proc, sent

    def test_merged_commit_on_main_dispatches_release(self):
        for status in ("identical", "ahead"):
            with self.subTest(status=status):
                (self.fake / "calls.log").unlink(missing_ok=True)
                proc, sent = self.dispatch(status)
                self.assertEqual(proc.returncode, 0, proc.stderr)
                self.assertEqual(sent, [["workflow", "run", "cloudflare-pages-deploy.yml",
                                         "--repo", REPO, "--ref", "main"]])

    def test_commit_not_on_main_refuses_dispatch(self):
        for status in ("behind", "diverged"):
            with self.subTest(status=status):
                (self.fake / "calls.log").unlink(missing_ok=True)
                proc, sent = self.dispatch(status)
                self.assertNotEqual(proc.returncode, 0)
                self.assertEqual(sent, [])

    def test_failed_dispatch_fails_the_step(self):
        self.fixture("dispatch_exit", "1")
        proc, _ = self.dispatch("identical")
        self.assertNotEqual(proc.returncode, 0)
        self.assertIn("dispatch failed", proc.stdout)


class WorkflowStartupGuards(unittest.TestCase):
    def workflow_files(self):
        files = sorted(WORKFLOWS.glob("*.yml")) + sorted(WORKFLOWS.glob("*.yaml"))
        self.assertTrue(files)
        return files

    def test_no_workflow_uses_pull_request_target(self):
        for path in self.workflow_files():
            with self.subTest(workflow=path.name):
                text = "\n".join(line.split("#", 1)[0] for line in path.read_text().splitlines())
                self.assertNotRegex(text, r"\bpull_request_target\b",
                                    "GitHub restricts pull_request_target on public repositories; "
                                    "runs fail at startup")

    def test_only_allowed_actions_are_used(self):
        pattern = re.compile(r"""^\s*(?:-\s*)?["']?uses["']?\s*:\s*["']?([^"'\s#]+)""")
        for path in self.workflow_files():
            for number, line in enumerate(path.read_text().splitlines(), 1):
                m = pattern.match(line)
                if not m:
                    continue
                action = m.group(1)
                with self.subTest(workflow=path.name, line=number, action=action):
                    allowed = action.startswith("./") or action.startswith(ALLOWED_ACTION_OWNERS)
                    self.assertTrue(allowed, "Actions policy only allows actions owned by the "
                                    "organization or created by GitHub; this run would fail at startup")

    def test_automerge_job_is_gated_to_dependabot(self):
        text = AUTOMERGE.read_text()
        for condition in ("github.actor == 'dependabot[bot]'",
                          "github.event.pull_request.user.login == 'dependabot[bot]'",
                          "github.event.pull_request.head.repo.full_name == github.repository",
                          "github.event.pull_request.base.ref == 'main'",
                          "!github.event.pull_request.draft",
                          "startsWith(github.event.pull_request.head.ref, 'dependabot/github_actions/')"):
            with self.subTest(condition=condition):
                self.assertIn(condition, text)

    def test_automerge_never_checks_out_pr_code(self):
        self.assertNotIn("actions/checkout", AUTOMERGE.read_text())


if __name__ == "__main__":
    unittest.main()
