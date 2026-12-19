"""Read-only live baseline check immediately before authorized Worker deployment."""
import json
import os
import re
import urllib.request

ACCOUNT = "3f55422f6f8c7dd8b74c8d938597dade"
WORKER = "aift-federation-verifier"
NAMESPACE = "dd6d58547bbf457db61e987d792b05b2"
DATABASE = "0812b1ae-1b1e-49c2-beae-ce01c37dccb7"
BASE = "/accounts/" + ACCOUNT
SCRIPT = BASE + "/workers/scripts/" + WORKER

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def need(ok, message):
    if not ok:
        raise ValueError(message)

def get(path):
    token = os.environ["CLOUDFLARE_API_TOKEN"]
    req = urllib.request.Request("https://api.cloudflare.com/client/v4" + path,
                                 headers={"Authorization": "Bearer " + token})
    try:
        with urllib.request.build_opener(NoRedirect).open(req, timeout=20) as r:
            raw = r.read(2_000_001)
        need(len(raw) <= 2_000_000, "oversized API response")
        obj = json.loads(raw)
        need(obj.get("success") is True, "API rejected read")
        return obj["result"]
    except Exception:
        raise ValueError("Cloudflare read failed: " + path) from None

def active(result):
    deployments = result["deployments"]
    need(bool(deployments), "no active deployment")
    versions = deployments[0]["versions"]
    need(len(versions) == 1 and versions[0]["percentage"] == 100, "traffic split or ambiguous deployment")
    return versions[0]["version_id"]

def export_ok(runtime):
    exports = runtime.get("exports")
    if not isinstance(exports, dict):
        return False
    item = exports.get("VerifierReceipt")
    return (isinstance(item, dict) and item.get("type") == "durable-object"
            and item.get("storage") == "sqlite" and item.get("state") in (None, "created")
            and not item.get("container")
            and {k for k,v in exports.items() if isinstance(v, dict) and v.get("type") == "durable-object"} == {"VerifierReceipt"})

def verify(read, recovery):
    need(re.fullmatch(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", recovery), "invalid recovery UUID")
    need(active(read(SCRIPT + "/deployments")) == recovery, "active recovery version changed")
    version = read(SCRIPT + "/versions/" + recovery)
    need(version.get("id") == recovery, "version ID mismatch")
    runtime = version.get("resources", {}).get("script_runtime", {})
    need(export_ok(runtime), "live declarative SQLite export not confirmed")
    need(not runtime.get("migration_tag") and not version.get("migration_tag"), "legacy migration tag reported")
    settings = read(SCRIPT + "/settings")
    bindings = settings["bindings"]
    do = [b for b in bindings if b.get("name") == "VERIFIER"]
    need(len(do) == 1 and do[0].get("type") == "durable_object_namespace" and do[0].get("namespace_id") == NAMESPACE
         and do[0].get("script_name") in (None, "", WORKER), "existing namespace binding differs")
    namespaces = read(BASE + "/workers/durable_objects/namespaces?page=1&per_page=100")
    need(isinstance(namespaces, list) and sum(n.get("id") == NAMESPACE and n.get("use_sqlite") is True and n.get("class") == "VerifierReceipt" and n.get("script") == WORKER for n in namespaces) == 1, "SQLite namespace not confirmed")
    scripts = read(BASE + "/workers/scripts")
    matches = [s for s in scripts if s.get("id") == WORKER]
    need(len(matches) == 1 and export_ok(matches[0]) and not matches[0].get("migration_tag"), "script export metadata differs")
    need(not settings.get("migration_tag"), "settings reports a legacy migration tag")
    need(not any(b.get("name") not in ("DB", "VERIFIER") and b.get("type") not in ("secret_text", "plain_text", "json") for b in bindings), "additional resource binding requires review")
    schedules = read(SCRIPT + "/schedules")
    need([s.get("cron") for s in schedules.get("schedules", [])] == ["0 * * * *"], "scheduled trigger differs")
    db = read(BASE + "/d1/database/" + DATABASE)
    need(db.get("uuid") == DATABASE and db.get("name") == "aift-verification-receipts", "existing D1 database differs")
    dbb = [b for b in bindings if b.get("name") == "DB"]
    need(not dbb or (len(dbb) == 1 and dbb[0].get("type") == "d1" and dbb[0].get("id", dbb[0].get("database_id")) == DATABASE), "conflicting existing D1 binding")
    need(active(read(SCRIPT + "/deployments")) == recovery, "active version changed during baseline check")

def recovery_version(read, pinned=""):
    """The version to verify and roll back to: a pinned UUID if given, else the live active version."""
    return pinned or active(read(SCRIPT + "/deployments"))

if __name__ == "__main__":
    try:
        recovery = recovery_version(get, os.environ.get("RECOVERY_VERSION", "").strip())
        verify(get, recovery)
    except (ValueError, KeyError, TypeError, IndexError) as exc:
        print("Live baseline rejected:", str(exc) if isinstance(exc, ValueError) else type(exc).__name__)
        raise SystemExit(1)
    output = os.environ.get("GITHUB_OUTPUT")
    if output:
        with open(output, "a", encoding="utf-8") as f:
            f.write("version=" + recovery + "\n")
    print("Live declarative export, existing SQLite namespace, D1 identity and active recovery version " + recovery + " confirmed.")
