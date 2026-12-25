#!/usr/bin/env python3
"""Read the gateway's commissioning state from reviewed files, not repository variables.

Inputs, both committed and therefore changed only through the same review and
exact-SHA checks as the gateway itself:
  * .github/federation-mcp-candidate/commissioning.json  (owner decisions)
  * .github/federation-mcp-candidate/wrangler.toml       (declared storage lifecycle)

The storage lifecycle is derived, not asserted: it is "declarative-sqlite" only
when the Worker declares exactly the AccountStore and WorkspaceStore Durable
Object classes, each exported with SQLite storage, and no legacy migrations.

Prints key=value lines for $GITHUB_OUTPUT. Exits non-zero, printing only a
reason code, on anything unexpected. Never reads or prints secrets.
"""
import json
import sys
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CANDIDATE = ROOT / ".github" / "federation-mcp-candidate"
SCHEMA = "aift.mcp-commissioning.v1"
WORKER = "aift-mcp-gateway"
CLASSES = {"AccountStore", "WorkspaceStore"}
AUTO = {"enabled", "disabled"}
INBOX = {"verified", "pending"}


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
    if not isinstance(raw, dict) or set(raw) != {"schema", "worker", "autoDeploy", "fiamInbox"}:
        raise Refused("commissioning_fields")
    if raw["schema"] != SCHEMA or raw["worker"] != WORKER:
        raise Refused("commissioning_identity")
    if raw["autoDeploy"] not in AUTO:
        raise Refused("auto_deploy_value")
    if raw["fiamInbox"] not in INBOX:
        raise Refused("fiam_inbox_value")
    return raw["autoDeploy"], raw["fiamInbox"]


def read(candidate=CANDIDATE):
    try:
        wrangler = tomllib.loads((candidate / "wrangler.toml").read_text(encoding="utf-8"))
        raw = json.loads((candidate / "commissioning.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raise Refused("unreadable")
    auto, inbox = commissioning(raw)
    return {"lifecycle": lifecycle(wrangler), "auto_deploy": auto, "fiam_inbox": inbox}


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
