#!/usr/bin/env python3
"""Cloudflare verification receipts for the Federation promotion pipeline.

A receipt binds one Cloudflare Pages execution (preview or production) to the
staged release manifest, the verifier evidence, the exact source commit and the
GitHub Actions run that consumed it.  It is generated only after the verifier
has passed, and it is re-verified before production promotion.

The receipt is a GitHub-produced, Cloudflare-evidenced attestation.  Cloudflare
returns the deployment/live evidence; GitHub runs the verifier and binds the
Cloudflare deployment ID and artifact manifest into the receipt.  A Cloudflare
native signature is not part of the existing Pages API; this is an evidence
verification receipt, not a Cloudflare-signed runtime attestation.

Usage:
  python3 scripts/cloudflare_verification_receipt.py generate \
      --mode preview --evidence evidence/production.json --site _site \
      --deployment-id <id> --deployment-url <url> --out preview-receipt.json

  python3 scripts/cloudflare_verification_receipt.py verify \
      --mode preview --receipt preview-receipt.json \
      --evidence evidence/production.json --site _site \
      --expected-commit <sha> --require-deployment-id

  python3 scripts/cloudflare_verification_receipt.py generate \
      --mode production --evidence evidence/production.json --site _site \
      --preview-receipt preview-receipt.json \
      --production-ids production-ids.json --out final-receipt.json

  python3 scripts/cloudflare_verification_receipt.py verify \
      --mode production --receipt final-receipt.json \
      --evidence evidence/production.json --site _site \
      --expected-commit <sha> \
      --preview-receipt preview-receipt.json \
      --production-ids production-ids.json \
      --require-deployment-id
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import base64
import subprocess
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

SCHEMA = "aift.cloudflare-verification-receipt/v1"
RELEASE_SCHEMA = "aift.release/1"
EVIDENCE_SCHEMA = "aift.deploy-evidence/1"
MANDATORY_LEASE_SECONDS = 600
UNSIGNED_MODE = "unsigned"
ED25519_MODE = "ed25519"
MONOLITHIC_AUTHORITY = "monolithic0de-compatible"


class ReceiptError(Exception):
    pass


def canonical(value: Any) -> bytes:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    return sha256_bytes(path.read_bytes())


def load_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path: Path, value: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, indent=2, sort_keys=True) + "\n", encoding="utf-8")


def receipt_id(receipt: dict[str, Any]) -> str:
    body = {key: value for key, value in receipt.items() if key not in ("receipt_id", "signature")}
    return sha256_bytes(canonical(body))


def parse_utc(value: str) -> datetime:
    if not isinstance(value, str) or not value.endswith("Z"):
        raise ReceiptError("timestamp must be ISO-8601 UTC ending in Z")
    return datetime.fromisoformat(value[:-1] + "+00:00").astimezone(timezone.utc)


def compute_lease_id(
    *,
    authority: str,
    commit: str,
    mode: str,
    run_id: int | None,
    issued_at: str,
    expires_at: str,
    ttl_seconds: int,
) -> str:
    return sha256_bytes(canonical({
        "authority": authority,
        "commit": commit,
        "mode": mode,
        "run_id": run_id,
        "issued_at": issued_at,
        "expires_at": expires_at,
        "ttl_seconds": ttl_seconds,
    }))


def ed25519_key_id(pubkey_pem: bytes) -> str:
    der = subprocess.run(
        ["openssl", "pkey", "-pubin", "-outform", "DER"],
        input=pubkey_pem,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        check=True,
        timeout=10,
    ).stdout
    return sha256_bytes(der)


def sign_ed25519(payload: bytes, privkey_path: Path) -> dict[str, Any]:
    pubkey_pem = subprocess.run(
        ["openssl", "pkey", "-in", str(privkey_path), "-pubout"],
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        check=True,
        timeout=10,
    ).stdout
    with tempfile.TemporaryDirectory() as tmpdir:
        msg_path = Path(tmpdir) / "msg.bin"
        sig_path = Path(tmpdir) / "sig.bin"
        msg_path.write_bytes(payload)
        subprocess.run(
            ["openssl", "pkeyutl", "-sign", "-inkey", str(privkey_path), "-rawin",
             "-in", str(msg_path), "-out", str(sig_path)],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=True,
            timeout=10,
        )
        sig_b64 = base64.b64encode(sig_path.read_bytes()).decode("ascii")
    return {
        "mode": "ed25519",
        "key_id": ed25519_key_id(pubkey_pem),
        "value": sig_b64,
    }


def verify_ed25519(payload: bytes, signature: dict[str, Any], pubkey_path: Path) -> bool:
    if not isinstance(signature, dict) or signature.get("mode") != "ed25519":
        return False
    sig_val = signature.get("value")
    if not isinstance(sig_val, str) or not sig_val:
        return False
    try:
        raw_sig = base64.b64decode(sig_val, validate=True)
        expected_kid = ed25519_key_id(pubkey_path.read_bytes())
    except (ValueError, OSError, subprocess.SubprocessError):
        return False
    if signature.get("key_id") != expected_kid:
        return False
    with tempfile.TemporaryDirectory() as tmpdir:
        msg_path = Path(tmpdir) / "msg.bin"
        sig_path = Path(tmpdir) / "sig.bin"
        msg_path.write_bytes(payload)
        sig_path.write_bytes(raw_sig)
        proc = subprocess.run(
            ["openssl", "pkeyutl", "-verify", "-pubin", "-inkey", str(pubkey_path),
             "-rawin", "-in", str(msg_path), "-sigfile", str(sig_path)],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=10,
        )
        return proc.returncode == 0


def checks_from_evidence(evidence: dict[str, Any]) -> dict[str, Any]:
    results = evidence.get("results") or []
    counts = evidence.get("counts") or {}
    browser = evidence.get("browser") or []
    release = evidence.get("release") or {}
    www = evidence.get("release_www")
    expected = evidence.get("expected_commit")
    return {
        "urls_checked": int(sum(counts.values())) if counts else len(results),
        "matches": int(counts.get("match", 0)),
        "stale": int(counts.get("stale", 0)),
        "transformed": int(counts.get("transformed", 0)),
        "mismatches": int(sum(counts.get(key, 0) for key in ("mismatch", "missing", "error"))),
        "discrepancies": len(evidence.get("discrepancies") or []),
        "browser_total": len(browser),
        "browser_ok": sum(1 for item in browser if item.get("ok")),
        "release": bool(release.get("ok")) and release.get("served_commit") == expected,
        "www": None if www is None else bool(www.get("ok")) and www.get("served_commit") == expected,
        "https_redirect": bool(evidence.get("https_redirect")) and all(
            item.get("ok") for item in evidence["https_redirect"]
        ),
        "www_redirect": (evidence.get("www_redirect") or {}).get("ok") if "www_redirect" in evidence else None,
        "purge_capability": (evidence.get("purge_capability") or {}).get("ok")
        if "purge_capability" in evidence else None,
        "purges": len(evidence.get("purges") or []),
        "edge_rewrites": sorted({rewrite for item in results for rewrite in item.get("edge_rewrites") or []}),
    }


def validate_evidence(evidence: dict[str, Any], commit: str, checks: dict[str, Any]) -> None:
    errors: list[str] = []
    if evidence.get("schema") != EVIDENCE_SCHEMA:
        errors.append("evidence schema mismatch")
    if evidence.get("verdict") != "pass":
        errors.append("evidence verdict is not pass")
    if evidence.get("expected_commit") != commit:
        errors.append("evidence expected_commit does not match the receipt commit")
    if evidence.get("discrepancies"):
        errors.append("evidence contains discrepancies")
    release = evidence.get("release") or {}
    if not release.get("ok") or release.get("served_commit") != commit:
        errors.append("evidence release does not serve the exact commit")
    if "release_www" in evidence:
        www = evidence["release_www"] or {}
        if not www.get("ok") or www.get("served_commit") != commit:
            errors.append("evidence www release does not serve the exact commit")
    if checks["urls_checked"] <= 0:
        errors.append("no URLs were checked")
    if checks["browser_total"] <= 0:
        errors.append("no browser checks were recorded")
    if checks["browser_ok"] != checks["browser_total"]:
        errors.append("one or more browser checks failed")
    if checks["mismatches"] != 0:
        errors.append("evidence contains URL/content mismatches")
    if checks["discrepancies"] != 0:
        errors.append("evidence discrepancies are non-zero")
    if errors:
        raise ReceiptError("; ".join(errors))


def build_receipt(
    *,
    mode: str,
    evidence: dict[str, Any],
    release: dict[str, Any],
    commit: str,
    deployment_id: str | None = None,
    deployment_url: str | None = None,
    preview_receipt: dict[str, Any] | None = None,
    production_ids: dict[str, Any] | None = None,
    lease_ttl_seconds: int = MANDATORY_LEASE_SECONDS,
    sign_key_file: Path | None = None,
) -> dict[str, Any]:
    if mode not in ("preview", "production"):
        raise ReceiptError("mode must be preview or production")
    if mode == "preview" and not (deployment_id and deployment_url):
        raise ReceiptError("preview receipts require a deployment ID and URL")
    if mode == "production" and not production_ids:
        raise ReceiptError("production receipts require production IDs")
    if not preview_receipt and mode == "production":
        raise ReceiptError("production receipts require the accepted preview receipt")
    checks = checks_from_evidence(evidence)
    validate_evidence(evidence, commit, checks)
    if release.get("schema") != RELEASE_SCHEMA or release.get("commit") != commit:
        raise ReceiptError("staged release manifest does not match the exact commit")

    if lease_ttl_seconds != MANDATORY_LEASE_SECONDS:
        raise ReceiptError(f"mandatory deployment lease must be exactly {MANDATORY_LEASE_SECONDS} seconds (10 minutes)")
    now_dt = datetime.now(timezone.utc).replace(microsecond=0)
    expires_dt = now_dt + timedelta(seconds=lease_ttl_seconds)
    now = now_dt.isoformat().replace("+00:00", "Z")
    expires_at = expires_dt.isoformat().replace("+00:00", "Z")
    receipt: dict[str, Any] = {
        "schema": SCHEMA,
        "mode": mode,
        "provider": "cloudflare",
        "platform": "Cloudflare Pages",
        "project": os.environ.get("PAGES_PROJECT", "aifreedomtrust"),
        "verified_at": now,
        "commit": commit,
        "ref": os.environ.get("GITHUB_REF_NAME", "main"),
        "cloudflare": {
            "deployment_id": deployment_id,
            "deployment_url": deployment_url,
            "evidence_sha256": sha256_file(Path(evidence.get("_path", ""))) if False else None,
            "release_manifest_sha256": None,
            "release_commit": commit,
            "verification_mode": (
                "preview_execution_before_promotion"
                if mode == "preview"
                else "post_publication_verification"
            ),
        },
        "checks": checks,
        "evidence": {
            "schema": evidence.get("schema"),
            "verdict": evidence.get("verdict"),
            "expected_commit": evidence.get("expected_commit"),
            "served_commit": (evidence.get("release") or {}).get("served_commit"),
            "discrepancies": evidence.get("discrepancies") or [],
            "results": len(evidence.get("results") or []),
            "browser": {
                "total": len(evidence.get("browser") or []),
                "ok": sum(1 for item in (evidence.get("browser") or []) if item.get("ok")),
            },
        },
        "github": {
            "repository": os.environ.get("GITHUB_REPOSITORY"),
            "run_id": int(os.environ["GITHUB_RUN_ID"]) if os.environ.get("GITHUB_RUN_ID") else None,
            "run_url": None,
            "workflow": os.environ.get("GITHUB_WORKFLOW"),
            "event": os.environ.get("GITHUB_EVENT_NAME"),
            "actor": os.environ.get("GITHUB_ACTOR"),
            "head_sha": os.environ.get("GITHUB_SHA"),
        },
        "authorization": {
            "authority": MONOLITHIC_AUTHORITY,
            "control_plane": "github-sovereign-gate",
            "deployment_adapter": "cloudflare-pages-replaceable",
            "lease": {
                "lease_id": compute_lease_id(
                    authority=MONOLITHIC_AUTHORITY,
                    commit=commit,
                    mode=mode,
                    run_id=int(os.environ["GITHUB_RUN_ID"]) if os.environ.get("GITHUB_RUN_ID") else None,
                    issued_at=now,
                    expires_at=expires_at,
                    ttl_seconds=lease_ttl_seconds,
                ),
                "issued_at": now,
                "expires_at": expires_at,
                "ttl_seconds": lease_ttl_seconds,
            },
        },
        "accepted_preview_receipt": None,
        "production": None,
    }

    # Evidence and release hashes are bound to the files actually checked.
    if "_path" not in evidence or "_path" not in release:
        raise ReceiptError("internal evidence path binding is missing")
    receipt["cloudflare"]["evidence_sha256"] = sha256_file(Path(evidence["_path"]))
    receipt["cloudflare"]["release_manifest_sha256"] = sha256_file(Path(release["_path"]))

    run_url = os.environ.get("GITHUB_RUN_URL")
    if not run_url and receipt["github"]["repository"] and receipt["github"]["run_id"]:
        run_url = (
            f"{os.environ.get('GITHUB_SERVER_URL', 'https://github.com')}/"
            f"{receipt['github']['repository']}/actions/runs/{receipt['github']['run_id']}"
        )
    receipt["github"]["run_url"] = run_url

    if mode == "production":
        assert production_ids is not None
        current = production_ids["current"]
        previous = production_ids["previous"]
        receipt["cloudflare"]["deployment_id"] = current["id"]
        receipt["cloudflare"]["deployment_url"] = current["url"]
        receipt["production"] = {
            "previous_deployment_id": previous["id"],
            "current_deployment_id": current["id"],
            "previous_url": previous["url"],
            "current_url": current["url"],
            "commit": production_ids.get("commit", commit),
            "project": production_ids.get("project", receipt["project"]),
            "captured_at": production_ids.get("captured_at"),
        }

    if preview_receipt is not None:
        if preview_receipt.get("receipt_id") != receipt_id(preview_receipt):
            raise ReceiptError("preview receipt ID does not match its body")
        if preview_receipt.get("mode") != "preview":
            raise ReceiptError("accepted preview receipt is not a preview receipt")
        if preview_receipt.get("commit") != commit:
            raise ReceiptError("accepted preview receipt commit does not match the production commit")
        if not preview_receipt.get("cloudflare", {}).get("deployment_id"):
            raise ReceiptError("accepted preview receipt has no Cloudflare deployment ID")
        receipt["accepted_preview_receipt"] = {
            "receipt_id": preview_receipt["receipt_id"],
            "mode": "preview",
            "commit": preview_receipt["commit"],
            "cloudflare": {
                "deployment_id": preview_receipt["cloudflare"]["deployment_id"],
                "deployment_url": preview_receipt["cloudflare"]["deployment_url"],
                "evidence_sha256": preview_receipt["cloudflare"]["evidence_sha256"],
                "release_manifest_sha256": preview_receipt["cloudflare"]["release_manifest_sha256"],
            },
            "checks": preview_receipt.get("checks"),
            "verified_at": preview_receipt.get("verified_at"),
        }
        if receipt["cloudflare"]["release_manifest_sha256"] != preview_receipt["cloudflare"]["release_manifest_sha256"]:
            raise ReceiptError("production release manifest differs from the accepted preview manifest")

    sealed = dict(receipt)
    sealed["receipt_id"] = receipt_id(sealed)
    if sign_key_file is not None:
        payload = canonical({k: v for k, v in sealed.items() if k not in ("receipt_id", "signature")})
        sealed["signature"] = sign_ed25519(payload, sign_key_file)
    else:
        # No signing key is configured: the receipt is unsigned and is protected
        # only by its receipt_id hash. It must not claim any attestation.
        sealed["signature"] = {
            "mode": UNSIGNED_MODE,
            "key_id": None,
            "value": None,
        }
    return sealed


def generate(args: argparse.Namespace) -> int:
    evidence_path = Path(args.evidence)
    site = Path(args.site)
    evidence = load_json(evidence_path)
    release_path = site / "release.json"
    if not release_path.is_file():
        print(f"ERROR missing staged release manifest: {release_path}", file=sys.stderr)
        return 1
    release = load_json(release_path)
    # Internal path binding for the receipt; removed before the receipt is written.
    evidence["_path"] = str(evidence_path)
    release["_path"] = str(release_path)
    commit = args.expected_commit or evidence.get("expected_commit") or release.get("commit")
    if not commit:
        print("ERROR no source commit available", file=sys.stderr)
        return 1
    preview = load_json(Path(args.preview_receipt)) if args.preview_receipt else None
    production_ids = load_json(Path(args.production_ids)) if args.production_ids else None
    try:
        receipt = build_receipt(
            mode=args.mode,
            evidence=evidence,
            release=release,
            commit=commit,
            deployment_id=args.deployment_id,
            deployment_url=args.deployment_url,
            preview_receipt=preview,
            production_ids=production_ids,
            lease_ttl_seconds=args.lease_ttl,
            sign_key_file=args.sign_key_file,
        )
    except (ReceiptError, KeyError, TypeError, ValueError) as error:
        print(f"ERROR {error}", file=sys.stderr)
        return 1
    # Remove the private path keys before writing the public receipt.
    for item in (evidence, release):
        item.pop("_path", None)
    write_json(Path(args.out), receipt)
    print(f"{args.mode} receipt: {receipt['receipt_id']} commit={commit[:12]}")
    return 0


def verify_receipt(
    receipt: dict[str, Any],
    evidence: dict[str, Any],
    release: dict[str, Any],
    *,
    mode: str,
    expected_commit: str,
    expected_run_id: int | None,
    require_deployment_id: bool,
    preview_receipt: dict[str, Any] | None,
    production_ids: dict[str, Any] | None,
    enforce_lease: bool = False,
    verify_pubkey: Path | None = None,
) -> list[str]:
    errors: list[str] = []

    def check(condition: bool, message: str) -> None:
        if not condition:
            errors.append(message)

    check(receipt.get("schema") == SCHEMA, "receipt schema mismatch")
    check(receipt.get("mode") == mode, "receipt mode mismatch")
    check(receipt.get("provider") == "cloudflare", "receipt provider is not Cloudflare")
    check(receipt.get("commit") == expected_commit, "receipt commit mismatch")
    body = {key: value for key, value in receipt.items() if key != "receipt_id"}
    check(receipt.get("receipt_id") == receipt_id(receipt), "receipt_id mismatch")
    check(bool((receipt.get("cloudflare") or {}).get("deployment_id")), "missing Cloudflare deployment ID")
    check(bool((receipt.get("cloudflare") or {}).get("deployment_url")), "missing Cloudflare deployment URL")
    if require_deployment_id and not (receipt.get("cloudflare") or {}).get("deployment_id"):
        errors.append("required deployment ID is missing")
    check((receipt.get("cloudflare") or {}).get("evidence_sha256") == sha256_file(Path(evidence["_path"])),
          "evidence hash mismatch")
    check((receipt.get("cloudflare") or {}).get("release_manifest_sha256")
          == sha256_file(Path(release["_path"])), "release manifest hash mismatch")
    check((receipt.get("cloudflare") or {}).get("release_commit") == expected_commit,
          "release commit mismatch")
    checks = receipt.get("checks") or {}
    check(checks.get("urls_checked", 0) > 0, "receipt has no URL checks")
    check(checks.get("browser_total", 0) == len(evidence.get("browser") or []),
          "receipt browser total does not match evidence")
    check(checks.get("browser_ok") == checks.get("browser_total"),
          "receipt has failed browser checks")
    check(checks.get("mismatches") == 0, "receipt has URL/content mismatches")
    check(checks.get("discrepancies") == 0, "receipt has discrepancies")
    check(evidence.get("verdict") == "pass", "evidence verdict is not pass")
    check(evidence.get("discrepancies") == [], "evidence has discrepancies")
    check(evidence.get("expected_commit") == expected_commit, "evidence commit mismatch")
    check((evidence.get("release") or {}).get("ok") is True, "evidence release did not pass")
    check((evidence.get("release") or {}).get("served_commit") == expected_commit,
          "evidence served commit mismatch")
    if "release_www" in evidence:
        www = evidence["release_www"] or {}
        check(www.get("ok") is True and www.get("served_commit") == expected_commit,
              "evidence www release did not pass")
    if "www_redirect" in evidence:
        check(bool((evidence.get("www_redirect") or {}).get("ok")),
              "evidence www redirect did not pass")
    if expected_run_id is not None:
        check((receipt.get("github") or {}).get("run_id") is not None, "receipt has no GitHub run ID")
        check(int(receipt["github"]["run_id"]) == int(expected_run_id), "GitHub run ID mismatch")
    if preview_receipt is not None:
        accepted = receipt.get("accepted_preview_receipt") or {}
        check(accepted.get("receipt_id") == preview_receipt.get("receipt_id"),
              "accepted preview receipt ID mismatch")
        check(preview_receipt.get("receipt_id") == receipt_id(preview_receipt),
              "preview receipt_id mismatch")
        check(preview_receipt.get("mode") == "preview", "accepted receipt is not a preview receipt")
        check(preview_receipt.get("commit") == expected_commit, "accepted preview commit mismatch")
        if expected_run_id is not None:
            check(int((preview_receipt.get("github") or {}).get("run_id") or 0) == int(expected_run_id),
                  "accepted preview run ID mismatch")
        check(bool((preview_receipt.get("cloudflare") or {}).get("deployment_id")),
              "accepted preview receipt has no deployment ID")
        check(accepted.get("cloudflare", {}).get("evidence_sha256")
              == (preview_receipt.get("cloudflare") or {}).get("evidence_sha256"),
              "accepted preview evidence hash mismatch")
        check((receipt.get("cloudflare") or {}).get("release_manifest_sha256")
              == (preview_receipt.get("cloudflare") or {}).get("release_manifest_sha256"),
              "production manifest differs from the accepted preview manifest")
    if production_ids is not None:
        current = production_ids.get("current") or {}
        previous = production_ids.get("previous") or {}
        production = receipt.get("production") or {}
        check(current.get("id") == (receipt.get("cloudflare") or {}).get("deployment_id"),
              "receipt deployment ID does not match production IDs")
        check(current.get("url") == (receipt.get("cloudflare") or {}).get("deployment_url"),
              "receipt deployment URL does not match production IDs")
        check(production.get("previous_deployment_id") == previous.get("id"),
              "receipt previous deployment ID mismatch")
        check(production.get("current_deployment_id") == current.get("id"),
              "receipt current deployment ID mismatch")
        check(previous.get("id") != current.get("id"), "production IDs do not show a new deployment")
    auth = receipt.get("authorization")
    if not isinstance(auth, dict):
        errors.append("receipt is missing Monolithic0de authorization metadata")
    else:
        check(auth.get("authority") == MONOLITHIC_AUTHORITY, "unexpected authorization authority")
        lease = auth.get("lease")
        if not isinstance(lease, dict):
            errors.append("receipt is missing mandatory ten-minute deployment lease")
        else:
            ttl = lease.get("ttl_seconds")
            check(ttl == MANDATORY_LEASE_SECONDS,
                  f"deployment lease TTL must be {MANDATORY_LEASE_SECONDS} seconds (10 minutes)")
            try:
                issued_dt = parse_utc(lease.get("issued_at", ""))
                expires_dt = parse_utc(lease.get("expires_at", ""))
                check(int((expires_dt - issued_dt).total_seconds()) == MANDATORY_LEASE_SECONDS,
                      "deployment lease window does not equal 600 seconds")
                expected_lid = compute_lease_id(
                    authority=str(auth.get("authority") or ""),
                    commit=expected_commit,
                    mode=mode,
                    run_id=(receipt.get("github") or {}).get("run_id"),
                    issued_at=lease["issued_at"],
                    expires_at=lease["expires_at"],
                    ttl_seconds=int(ttl) if isinstance(ttl, int) else -1,
                )
                check(lease.get("lease_id") == expected_lid, "deployment lease_id mismatch")
                if enforce_lease:
                    now_dt = datetime.now(timezone.utc)
                    check(now_dt <= expires_dt, "deployment lease has expired")
            except ReceiptError as exc:
                errors.append(str(exc))
    # Signature modes: "unsigned" (no key configured) or "ed25519".
    # Unknown modes are rejected, and an Ed25519 signature counts only when a
    # public key is supplied to verify it.
    signature = receipt.get("signature")
    if signature is not None:
        sig_mode = signature.get("mode") if isinstance(signature, dict) else None
        if sig_mode == UNSIGNED_MODE:
            check(signature.get("key_id") is None and signature.get("value") is None,
                  "unsigned receipt must not carry a key_id or signature value")
            check(verify_pubkey is None, "unsigned receipt cannot satisfy required signature verification")
        elif sig_mode == ED25519_MODE:
            if verify_pubkey is None:
                errors.append("Ed25519 receipt signature is unverified (no --verify-pubkey supplied)")
            else:
                payload = canonical({k: v for k, v in receipt.items() if k not in ("receipt_id", "signature")})
                check(verify_ed25519(payload, signature, verify_pubkey),
                      "Ed25519 receipt signature verification failed")
        else:
            errors.append(f"unknown receipt signature mode: {sig_mode!r}")
    elif verify_pubkey is not None:
        errors.append("receipt has no signature to verify")
    return errors


def verify(args: argparse.Namespace) -> int:
    evidence_path = Path(args.evidence)
    site = Path(args.site)
    receipt = load_json(Path(args.receipt))
    evidence = load_json(evidence_path)
    release = load_json(site / "release.json")
    evidence["_path"] = str(evidence_path)
    release["_path"] = str(site / "release.json")
    preview = load_json(Path(args.preview_receipt)) if args.preview_receipt else None
    production_ids = load_json(Path(args.production_ids)) if args.production_ids else None
    expected_run_id = args.expected_run_id
    if expected_run_id is None and os.environ.get("GITHUB_RUN_ID"):
        expected_run_id = int(os.environ["GITHUB_RUN_ID"])
    errors = verify_receipt(
        receipt,
        evidence,
        release,
        mode=args.mode,
        expected_commit=args.expected_commit,
        expected_run_id=expected_run_id,
        require_deployment_id=args.require_deployment_id,
        preview_receipt=preview,
        production_ids=production_ids,
        enforce_lease=args.enforce_lease,
        verify_pubkey=args.verify_pubkey,
    )
    if errors:
        print(json.dumps({"verdict": "REJECTED", "errors": errors}, indent=2, sort_keys=True))
        return 1
    print(json.dumps({
        "verdict": "ACCEPTED",
        "receipt_id": receipt["receipt_id"],
        "mode": receipt["mode"],
        "commit": receipt["commit"],
        "cloudflare_deployment_id": receipt["cloudflare"]["deployment_id"],
        "cloudflare_deployment_url": receipt["cloudflare"]["deployment_url"],
        "urls_checked": receipt["checks"]["urls_checked"],
        "browser": f"{receipt['checks']['browser_ok']}/{receipt['checks']['browser_total']}",
        "preview_receipt_id": (receipt.get("accepted_preview_receipt") or {}).get("receipt_id"),
    }, indent=2, sort_keys=True))
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)

    def add_common(cmd: argparse.ArgumentParser) -> None:
        cmd.add_argument("--mode", required=True, choices=("preview", "production"))
        cmd.add_argument("--evidence", required=True, type=Path)
        cmd.add_argument("--site", required=True, type=Path)
        cmd.add_argument("--expected-commit")
        cmd.add_argument("--out", type=Path)
        cmd.add_argument("--deployment-id")
        cmd.add_argument("--deployment-url")
        cmd.add_argument("--preview-receipt", type=Path)
        cmd.add_argument("--production-ids", type=Path)

    generate = sub.add_parser("generate", help="create a Cloudflare verification receipt")
    add_common(generate)
    generate.add_argument("--lease-ttl", type=int, default=MANDATORY_LEASE_SECONDS)
    generate.add_argument("--sign-key-file", type=Path)
    generate.set_defaults(function=generate_receipt)

    verify_parser = sub.add_parser("verify", help="verify a Cloudflare verification receipt")
    verify_parser.add_argument("--receipt", required=True, type=Path)
    verify_parser.add_argument("--mode", required=True, choices=("preview", "production"))
    verify_parser.add_argument("--evidence", required=True, type=Path)
    verify_parser.add_argument("--site", required=True, type=Path)
    verify_parser.add_argument("--expected-commit", required=True)
    verify_parser.add_argument("--expected-run-id", type=int)
    verify_parser.add_argument("--require-deployment-id", action="store_true")
    verify_parser.add_argument("--preview-receipt", type=Path)
    verify_parser.add_argument("--production-ids", type=Path)
    verify_parser.add_argument("--enforce-lease", action="store_true")
    verify_parser.add_argument("--verify-pubkey", type=Path)
    verify_parser.set_defaults(function=verify_receipt_command)
    return parser


def generate_receipt(args: argparse.Namespace) -> int:
    return generate(args)


def verify_receipt_command(args: argparse.Namespace) -> int:
    return verify(args)


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    return int(args.function(args))


if __name__ == "__main__":
    raise SystemExit(main())
