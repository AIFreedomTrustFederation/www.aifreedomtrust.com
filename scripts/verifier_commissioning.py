#!/usr/bin/env python3
"""Read the Federation Verifier's commissioning state from reviewed files.

Replaces the VERIFIER_APPROVED_SHA and VERIFIER_CONFIRMED_LIFECYCLE repository
variables. Inputs, both committed and changed only through review:
  * .github/federation-verifier-candidate/commissioning.json  (owner decisions)
  * .github/federation-verifier-candidate/wrangler.toml       (declared storage)

The lifecycle is derived: "declarative-sqlite" only when the Worker declares
exactly the VerifierReceipt Durable Object class, exported with SQLite storage,
and no legacy migrations. "deploy" is the committed emergency switch.

Prints key=value lines for $GITHUB_OUTPUT. Exits non-zero with a reason code on
anything unexpected. Never reads or prints secrets.
"""
import json
import sys
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CANDIDATE = ROOT / ".github" / "federation-verifier-candidate"
SCHEMA = "aift.verifier-commissioning.v1"
WORKER = "aift-federation-verifier"
CLASSES = {"VerifierReceipt"}
DEPLOY = {"enabled", "disabled"}


class Refused(Exception):
    pass


def lifecycle(wrangler):
    if wrangler.get("name") != WORKER:
        raise Refused("worker_name")
    if "migrations" in wrangler:
        raise Refused("legacy_migrations")
    bindings = (wrangler.get("durable_objects") or {}).get("bindings") or []
    classes = [b.get("class_name") for b in bindings]
    if sorted(classes) != sorted(CLASSES) or any(b.get("script_name") for b in bindings):
        raise Refused("durable_object_classes")
    exports = wrangler.get("exports") or {}
    for name in CLASSES:
        entry = exports.get(name) or {}
        if entry.get("type") != "durable-object" or entry.get("storage") != "sqlite":
            raise Refused("durable_object_storage")
    return "declarative-sqlite"


def commissioning(raw):
    if not isinstance(raw, dict) or set(raw) != {"schema", "worker", "deploy"}:
        raise Refused("commissioning_fields")
    if raw["schema"] != SCHEMA or raw["worker"] != WORKER:
        raise Refused("commissioning_identity")
    if raw["deploy"] not in DEPLOY:
        raise Refused("deploy_value")
    return raw["deploy"]


def read(candidate=CANDIDATE):
    try:
        wrangler = tomllib.loads((candidate / "wrangler.toml").read_text(encoding="utf-8"))
        raw = json.loads((candidate / "commissioning.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raise Refused("unreadable")
    deploy = commissioning(raw)
    return {"lifecycle": lifecycle(wrangler), "deploy": deploy}


def main():
    try:
        state = read()
    except Refused as exc:
        print(f"Commissioning refused: {exc}", file=sys.stderr)
        return 1
    for key, value in state.items():
        print(f"{key}={value}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
