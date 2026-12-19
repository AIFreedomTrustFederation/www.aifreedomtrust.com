"""Tests for the Cloudflare verification receipt binding and tamper checks."""

from __future__ import annotations

import importlib.util
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts" / "cloudflare_verification_receipt.py"
SPEC = importlib.util.spec_from_file_location("aift_receipt", SCRIPT)
assert SPEC and SPEC.loader
receipt_module = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(receipt_module)

COMMIT = "a" * 40
OTHER = "b" * 40


def write_site(site: Path, commit: str = COMMIT) -> None:
    site.mkdir(parents=True, exist_ok=True)
    (site / "release.json").write_text(
        json.dumps({"schema": "aift.release/1", "commit": commit, "index.html": {"sha256": "0" * 64}}),
        encoding="utf-8",
    )


def evidence(commit: str = COMMIT) -> dict:
    return {
        "schema": "aift.deploy-evidence/1",
        "verdict": "pass",
        "expected_commit": commit,
        "counts": {"match": 2},
        "results": [
            {"path": "/", "status": 200, "served_commit": commit, "edge_rewrites": ["/"]},
            {"path": "/docs/", "status": 200, "served_commit": commit, "edge_rewrites": ["/docs/"]},
        ],
        "browser": [
            {"profile": "chromium", "path": "/", "ok": True},
            {"profile": "chromium", "path": "/docs/", "ok": True},
        ],
        "release": {
            "url": "https://aifreedomtrust.com/",
            "status": 200,
            "expected_commit": commit,
            "served_commit": commit,
            "ok": True,
            "cache_control": "no-store",
        },
        "release_www": {
            "url": "https://www.aifreedomtrust.com/",
            "status": 200,
            "expected_commit": commit,
            "served_commit": commit,
            "ok": True,
            "cache_control": "no-store",
        },
        "www_redirect": {"ok": True},
        "https_redirect": [{"ok": True}, {"ok": True}],
        "purge_capability": {"ok": True},
        "purges": [{"status": 200}],
        "discrepancies": [],
        "checked_at": "2026-12-07T00:00:00Z",
    }


class ReceiptTests(unittest.TestCase):
    def setUp(self) -> None:
        self._temp = tempfile.TemporaryDirectory()
        self.addCleanup(self._temp.cleanup)
        self.root = Path(self._temp.name)
        self.site = self.root / "site"
        write_site(self.site)
        self.evidence_path = self.root / "production.json"
        self.evidence_path.write_text(json.dumps(evidence()), encoding="utf-8")

    def run_cli(self, *args: str) -> int:
        return receipt_module.main(list(args))

    def test_preview_receipt_binds_evidence_and_commit(self) -> None:
        out = self.root / "preview.json"
        env = {
            **os.environ,
            "GITHUB_REPOSITORY": "AIFreedomTrustFederation/www.aifreedomtrust.com",
            "GITHUB_RUN_ID": "123456",
            "GITHUB_SHA": COMMIT,
            "GITHUB_REF_NAME": "main",
            "GITHUB_EVENT_NAME": "push",
            "GITHUB_ACTOR": "hermes",
            "PAGES_PROJECT": "aifreedomtrust",
        }
        old = os.environ.copy()
        os.environ.update(env)
        def restore() -> None:
            os.environ.clear()
            os.environ.update(old)
        self.addCleanup(restore)

        code = self.run_cli(
            "generate", "--mode", "preview", "--evidence", str(self.evidence_path),
            "--site", str(self.site), "--deployment-id", "preview-deployment",
            "--deployment-url", "https://preview.example", "--out", str(out),
        )
        self.assertEqual(code, 0)
        receipt = json.loads(out.read_text())
        self.assertEqual(receipt["receipt_id"], receipt_module.receipt_id(receipt))
        self.assertEqual(receipt["commit"], COMMIT)
        self.assertEqual(receipt["cloudflare"]["deployment_id"], "preview-deployment")
        self.assertEqual(receipt["checks"]["browser_ok"], 2)
        self.assertEqual(receipt["checks"]["urls_checked"], 2)

        code = self.run_cli(
            "verify", "--mode", "preview", "--receipt", str(out),
            "--evidence", str(self.evidence_path), "--site", str(self.site),
            "--expected-commit", COMMIT, "--expected-run-id", "123456",
            "--require-deployment-id",
        )
        self.assertEqual(code, 0)

        # Tamper with the committed identity: must be rejected.
        tampered = dict(receipt)
        tampered["commit"] = OTHER
        tampered_path = self.root / "tampered.json"
        tampered_path.write_text(json.dumps(tampered), encoding="utf-8")
        code = self.run_cli(
            "verify", "--mode", "preview", "--receipt", str(tampered_path),
            "--evidence", str(self.evidence_path), "--site", str(self.site),
            "--expected-commit", COMMIT,
        )
        self.assertEqual(code, 1)

    def test_production_receipt_chains_to_preview_and_requires_deployment_ids(self) -> None:
        preview = self.root / "preview.json"
        ids = self.root / "production-ids.json"
        final = self.root / "final.json"
        env = {
            **os.environ,
            "GITHUB_REPOSITORY": "AIFreedomTrustFederation/www.aifreedomtrust.com",
            "GITHUB_RUN_ID": "123456",
            "GITHUB_SHA": COMMIT,
            "GITHUB_REF_NAME": "main",
            "GITHUB_EVENT_NAME": "push",
            "GITHUB_ACTOR": "hermes",
            "PAGES_PROJECT": "aifreedomtrust",
        }
        old = os.environ.copy()
        os.environ.update(env)
        self.addCleanup(lambda: os.environ.update(old))

        self.assertEqual(self.run_cli(
            "generate", "--mode", "preview", "--evidence", str(self.evidence_path),
            "--site", str(self.site), "--deployment-id", "preview-deployment",
            "--deployment-url", "https://preview.example", "--out", str(preview),
        ), 0)
        ids.write_text(json.dumps({
            "previous": {"id": "old-deployment", "url": "https://aifreedomtrust.com/"},
            "current": {"id": "new-deployment", "url": "https://aifreedomtrust.com/"},
            "commit": COMMIT,
            "project": "aifreedomtrust",
            "captured_at": "2026-12-07T00:00:00Z",
        }), encoding="utf-8")

        self.assertEqual(self.run_cli(
            "generate", "--mode", "production", "--evidence", str(self.evidence_path),
            "--site", str(self.site), "--preview-receipt", str(preview),
            "--production-ids", str(ids), "--out", str(final),
        ), 0)
        final_receipt = json.loads(final.read_text())
        self.assertEqual(final_receipt["accepted_preview_receipt"]["receipt_id"],
                         json.loads(preview.read_text())["receipt_id"])
        self.assertEqual(final_receipt["cloudflare"]["deployment_id"], "new-deployment")
        self.assertEqual(final_receipt["production"]["previous_deployment_id"], "old-deployment")
        self.assertEqual(final_receipt["production"]["current_deployment_id"], "new-deployment")

        self.assertEqual(self.run_cli(
            "verify", "--mode", "production", "--receipt", str(final),
            "--evidence", str(self.evidence_path), "--site", str(self.site),
            "--expected-commit", COMMIT, "--expected-run-id", "123456",
            "--preview-receipt", str(preview), "--production-ids", str(ids),
            "--require-deployment-id",
        ), 0)

        # Rollback to the old deployment is not a valid promotion of the new receipt.
        tampered_ids = json.loads(ids.read_text())
        tampered_ids["current"]["id"] = "old-deployment"
        tampered_ids_path = self.root / "tampered-ids.json"
        tampered_ids_path.write_text(json.dumps(tampered_ids), encoding="utf-8")
        code = self.run_cli(
            "verify", "--mode", "production", "--receipt", str(final),
            "--evidence", str(self.evidence_path), "--site", str(self.site),
            "--expected-commit", COMMIT, "--expected-run-id", "123456",
            "--preview-receipt", str(preview), "--production-ids", str(tampered_ids_path),
            "--require-deployment-id",
        )
        self.assertEqual(code, 1)



    def test_mandatory_ten_minute_lease_and_expiry_rejection(self) -> None:
        out = self.root / "lease-preview.json"
        # Non-600s TTL must be rejected.
        bad_code = self.run_cli(
            "generate", "--mode", "preview", "--evidence", str(self.evidence_path),
            "--site", str(self.site), "--deployment-id", "dep-lease",
            "--deployment-url", "https://preview.example", "--lease-ttl", "300",
            "--out", str(out),
        )
        self.assertEqual(bad_code, 1)

        # Default 600s lease succeeds and passes --enforce-lease.
        self.assertEqual(self.run_cli(
            "generate", "--mode", "preview", "--evidence", str(self.evidence_path),
            "--site", str(self.site), "--deployment-id", "dep-lease",
            "--deployment-url", "https://preview.example", "--out", str(out),
        ), 0)
        receipt = json.loads(out.read_text())
        lease = receipt["authorization"]["lease"]
        self.assertEqual(lease["ttl_seconds"], 600)
        self.assertEqual(receipt["authorization"]["authority"], "monolithic0de-compatible")

        self.assertEqual(self.run_cli(
            "verify", "--mode", "preview", "--receipt", str(out),
            "--evidence", str(self.evidence_path), "--site", str(self.site),
            "--expected-commit", COMMIT, "--require-deployment-id", "--enforce-lease",
        ), 0)

        # Expired lease must fail closed when --enforce-lease is set.
        receipt["authorization"]["lease"]["issued_at"] = "2020-01-01T00:00:00Z"
        receipt["authorization"]["lease"]["expires_at"] = "2020-01-01T00:10:00Z"
        receipt["authorization"]["lease"]["lease_id"] = receipt_module.compute_lease_id(
            authority="monolithic0de-compatible",
            commit=COMMIT,
            mode="preview",
            run_id=(receipt.get("github") or {}).get("run_id"),
            issued_at="2020-01-01T00:00:00Z",
            expires_at="2020-01-01T00:10:00Z",
            ttl_seconds=600,
        )
        receipt["receipt_id"] = receipt_module.receipt_id(receipt)
        expired_path = self.root / "expired.json"
        expired_path.write_text(json.dumps(receipt), encoding="utf-8")
        self.assertEqual(self.run_cli(
            "verify", "--mode", "preview", "--receipt", str(expired_path),
            "--evidence", str(self.evidence_path), "--site", str(self.site),
            "--expected-commit", COMMIT, "--require-deployment-id", "--enforce-lease",
        ), 1)

    def test_ed25519_signed_receipt_roundtrip_and_tamper_rejection(self) -> None:
        import subprocess
        priv = self.root / "ed25519.key"
        pub = self.root / "ed25519.pub"
        subprocess.run(["openssl", "genpkey", "-algorithm", "ED25519", "-out", str(priv)],
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        subprocess.run(["openssl", "pkey", "-in", str(priv), "-pubout", "-out", str(pub)],
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        out = self.root / "signed-preview.json"
        self.assertEqual(self.run_cli(
            "generate", "--mode", "preview", "--evidence", str(self.evidence_path),
            "--site", str(self.site), "--deployment-id", "dep-signed",
            "--deployment-url", "https://preview.example",
            "--sign-key-file", str(priv), "--out", str(out),
        ), 0)
        receipt = json.loads(out.read_text())
        self.assertEqual(receipt["signature"]["mode"], "ed25519")
        self.assertEqual(self.run_cli(
            "verify", "--mode", "preview", "--receipt", str(out),
            "--evidence", str(self.evidence_path), "--site", str(self.site),
            "--expected-commit", COMMIT, "--require-deployment-id",
            "--enforce-lease", "--verify-pubkey", str(pub),
        ), 0)
        # Tampering with signature must fail closed.
        receipt["signature"]["value"] = "AAAA"
        bad = self.root / "bad-sig.json"
        bad.write_text(json.dumps(receipt), encoding="utf-8")
        self.assertEqual(self.run_cli(
            "verify", "--mode", "preview", "--receipt", str(bad),
            "--evidence", str(self.evidence_path), "--site", str(self.site),
            "--expected-commit", COMMIT, "--require-deployment-id",
            "--verify-pubkey", str(pub),
        ), 1)


    def _preview_args(self, out: Path, *extra: str) -> list[str]:
        return [
            "generate", "--mode", "preview", "--evidence", str(self.evidence_path),
            "--site", str(self.site), "--deployment-id", "dep-sig",
            "--deployment-url", "https://preview.example", *extra, "--out", str(out),
        ]

    def _verify_args(self, receipt: Path, *extra: str) -> list[str]:
        return [
            "verify", "--mode", "preview", "--receipt", str(receipt),
            "--evidence", str(self.evidence_path), "--site", str(self.site),
            "--expected-commit", COMMIT, "--require-deployment-id", *extra,
        ]

    def test_unsigned_receipt_is_labelled_unsigned_and_accepted(self) -> None:
        out = self.root / "unsigned.json"
        self.assertEqual(self.run_cli(*self._preview_args(out)), 0)
        receipt = json.loads(out.read_text())
        self.assertEqual(receipt["signature"], {"mode": "unsigned", "key_id": None, "value": None})
        self.assertNotIn("oidc", json.dumps(receipt).lower())
        self.assertEqual(self.run_cli(*self._verify_args(out, "--enforce-lease")), 0)

    def test_unsigned_receipt_cannot_satisfy_required_signature_verification(self) -> None:
        import subprocess
        priv = self.root / "req.key"
        pub = self.root / "req.pub"
        subprocess.run(["openssl", "genpkey", "-algorithm", "ED25519", "-out", str(priv)],
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        subprocess.run(["openssl", "pkey", "-in", str(priv), "-pubout", "-out", str(pub)],
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        out = self.root / "unsigned-required.json"
        self.assertEqual(self.run_cli(*self._preview_args(out)), 0)
        self.assertEqual(self.run_cli(*self._verify_args(out, "--verify-pubkey", str(pub))), 1)

    def test_unknown_or_misleading_signature_modes_are_rejected(self) -> None:
        out = self.root / "modes.json"
        self.assertEqual(self.run_cli(*self._preview_args(out)), 0)
        base = json.loads(out.read_text())
        cases = {
            "oidc-claim": {"mode": "github-oidc-sha256-attestation", "key_id": None, "value": None},
            "unknown": {"mode": "made-up-mode", "key_id": None, "value": None},
            "unsigned-with-value": {"mode": "unsigned", "key_id": None, "value": "AAAA"},
            "ed25519-unverified": {"mode": "ed25519", "key_id": "0" * 64, "value": "AAAA"},
            "not-an-object": "unsigned",
        }
        for name, signature in cases.items():
            with self.subTest(name=name):
                receipt = dict(base)
                receipt["signature"] = signature
                receipt["receipt_id"] = receipt_module.receipt_id(receipt)
                path = self.root / f"{name}.json"
                path.write_text(json.dumps(receipt), encoding="utf-8")
                self.assertEqual(self.run_cli(*self._verify_args(path)), 1)


if __name__ == "__main__":
    unittest.main()
