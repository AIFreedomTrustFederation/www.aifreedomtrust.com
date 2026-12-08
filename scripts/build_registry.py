#!/usr/bin/env python3
"""Build the AIFT-OS Federation registry from aift.app.json manifests.

* Validates every federation/manifests/*.aift.app.json against
  os/schema/aift.app.schema.json (stdlib-only JSON Schema subset validator).
* Requires immutable source pins: a 40-hex commit, or "self" for apps that
  ship inside this www.aifreedomtrust.com deployment.
* Computes an *effective* readiness per app. Declared status can only be
  downgraded, never upgraded, and launchability is decided here, not by the
  manifest: nothing executes merely because it is declared.
* Emits os/data/registry.json deterministically (no timestamps), so CI can
  check that the committed registry is current.

  python scripts/build_registry.py            # write os/data/registry.json
  python scripts/build_registry.py --check    # CI: validate + fail if stale
  python scripts/build_registry.py --pin      # resolve "PIN"/old SHAs to each repo's current HEAD (network)
  python scripts/build_registry.py --discover # fetch repo-owned aift.app.json at each pinned SHA (network)

Repo-owned manifests: --discover downloads `aift.app.json` from the root of
each pinned source repository (and every repository listed in
federation/sources.json) *at the pinned commit only*, and records the bytes and
their SHA-256 in federation/repo-manifests/. The offline build then prefers a
valid repo-owned manifest over the central copy and falls back to the central
manifest otherwise. Manifests are data: nothing from a repository is executed.
"""
import argparse, datetime, hashlib, json, re, subprocess, sys, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCHEMA = ROOT / "os" / "schema" / "aift.app.schema.json"
MANIFESTS = ROOT / "federation" / "manifests"
REGISTRY = ROOT / "os" / "data" / "registry.json"
LIBRARY = ROOT / "os" / "data" / "library.json"
SELF_REPO = "AIFreedomTrustFederation/www.aifreedomtrust.com"
RANK = ["unavailable", "planned", "experimental", "preview", "available"]
HEX40 = re.compile(r"^[0-9a-f]{40}$")
REPO_MANIFESTS = ROOT / "federation" / "repo-manifests"
LOCK = REPO_MANIFESTS / "lock.json"
SOURCES = ROOT / "federation" / "sources.json"
SUPPORTED_APP_API = {"0.1"}
EVIDENCE_MAX_AGE_DAYS = 45
PRIVILEGED = ("financial", "admin", "device.actuators")
# The only loopback origin an app may contact from the browser desktop: the
# authenticated AIFT-Runtime Aetherion gateway (mirrors os/js/broker.mjs
# LOOPBACK_AI_ORIGINS and the /os/ CSP connect-src in _headers).
GATEWAY_ORIGINS = {"http://127.0.0.1:8796"}
LOOPBACK_ORIGIN = re.compile(r"^https?://(127\.\d+\.\d+\.\d+|localhost|\[::1\])(:\d+)?$")
MCP_ENDPOINT = re.compile(r"^/mcp/[a-z][a-z0-9-]*/?$")
MCP_SCOPES = {"booksmith:read", "booksmith:write", "booksmith:export"}


def validate_mcp(m: dict) -> list[str]:
    """Checks the schema does not express: endpoint shape, scope allowlist, and
    an identity the gateway can authenticate against (never none/guest)."""
    if "mcp" not in m:
        return []
    errs = []
    mc = m["mcp"]
    if not isinstance(mc, dict):
        return [f"$: mcp must be an object"]
    endpoint = mc.get("endpoint")
    if not isinstance(endpoint, str) or not MCP_ENDPOINT.match(endpoint):
        errs.append(f"$: mcp.endpoint must match {MCP_ENDPOINT.pattern}")
    scopes = mc.get("authScopes")
    if not isinstance(scopes, list) or not scopes or any(s not in MCP_SCOPES for s in scopes):
        errs.append(f"$: mcp.authScopes must be a non-empty array from {sorted(MCP_SCOPES)}")
    identity = (m.get("identity") or {}).get("required")
    if identity in ("none", "guest"):
        errs.append(f"$: mcp requires identity.required 'participant' or stronger (got {identity!r})")
    tools = mc.get("tools")
    if not isinstance(tools, list) or not tools:
        errs.append("$: mcp.tools must be a non-empty array")
    else:
        seen = set()
        for t in tools:
            if not isinstance(t, dict):
                errs.append("$: every mcp.tools entry must be an object")
                continue
            name = t.get("name")
            if not isinstance(name, str) or not name:
                errs.append("$: every mcp.tools entry needs a string name")
                continue
            if name in seen:
                errs.append("$: duplicate mcp.tools names")
            seen.add(name)
            for field in ("title", "description"):
                if not isinstance(t.get(field), str) or not t[field].strip():
                    errs.append(f"$: mcp.tools entry {name!r} needs a non-empty string {field}")
            extra = set(t) - {"name", "title", "description"}
            if extra:
                errs.append(f"$: mcp.tools entry {name!r} has unexpected properties {sorted(extra)}")
    return errs
# Entry kinds a repository may declare for itself. builtin/static-view run code or
# serve files from *this* site, so only a reviewed central manifest may use them.
REPO_ENTRY_KINDS = {"external-url", "local-service", "native", "none"}


# ---------------------------------------------------------------- schema ---
def validate(instance, schema, path="$"):
    """Validate the JSON Schema subset used by aift.app.schema.json."""
    errors = []
    if "anyOf" in schema:
        if not any(not validate(instance, s, path) for s in schema["anyOf"]):
            errors.append(f"{path}: does not match any allowed form")
        return errors
    if "const" in schema and instance != schema["const"]:
        errors.append(f"{path}: must equal {schema['const']!r}")
    if "enum" in schema and instance not in schema["enum"]:
        errors.append(f"{path}: {instance!r} not in {schema['enum']}")
    t = schema.get("type")
    if t is not None:
        types = t if isinstance(t, list) else [t]
        ok = {"string": isinstance(instance, str), "integer": isinstance(instance, int) and not isinstance(instance, bool),
              "boolean": isinstance(instance, bool), "object": isinstance(instance, dict), "array": isinstance(instance, list),
              "null": instance is None, "number": isinstance(instance, (int, float)) and not isinstance(instance, bool)}
        if not any(ok[x] for x in types):
            return errors + [f"{path}: expected {t}"]
    if isinstance(instance, str):
        if len(instance) < schema.get("minLength", 0):
            errors.append(f"{path}: shorter than {schema['minLength']}")
        if "maxLength" in schema and len(instance) > schema["maxLength"]:
            errors.append(f"{path}: longer than {schema['maxLength']}")
        if "pattern" in schema and not re.search(schema["pattern"], instance):
            errors.append(f"{path}: does not match {schema['pattern']}")
    if isinstance(instance, list):
        if len(instance) < schema.get("minItems", 0):
            errors.append(f"{path}: needs at least {schema['minItems']} items")
        for i, item in enumerate(instance):
            errors += validate(item, schema.get("items", {}), f"{path}[{i}]")
    if isinstance(instance, dict):
        props = schema.get("properties", {})
        for key in schema.get("required", []):
            if key not in instance:
                errors.append(f"{path}: missing required '{key}'")
        for key, value in instance.items():
            if key in props:
                errors += validate(value, props[key], f"{path}.{key}")
            elif schema.get("additionalProperties") is False:
                errors.append(f"{path}: unexpected property '{key}'")
    return errors


# ------------------------------------------------------------ readiness ---
def site_file(path: str) -> Path:
    clean = path.split("?")[0].split("#")[0]
    target = (ROOT / clean).resolve()
    target.relative_to(ROOT)  # raises if it escapes the site
    return target


def library_check(target: str = "os/data/library.json") -> tuple[bool, str]:
    """Every file in a pinned collection index must match its SHA-256."""
    try:
        index = json.loads(site_file(target).read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        return False, f"pinned index unreadable: {target} ({exc.__class__.__name__})"
    for doc in index["documents"]:
        p = ROOT / index["contentRoot"] / doc["path"]
        if not p.is_file() or hashlib.sha256(p.read_bytes()).hexdigest() != doc["sha256"]:
            return False, f"pinned document mismatch: {doc['path']}"
    return True, f"{len(index['documents'])} documents match {index['source']['commit'][:12]}"


def assess(m: dict, as_of: str | None = None) -> tuple[dict, list[str]]:
    errors, checks = [], []
    declared = m["status"]
    ceiling = "available"
    def cap(level, why):
        nonlocal ceiling
        if RANK.index(level) < RANK.index(ceiling):
            ceiling = level
        checks.append({"check": why, "ok": False})
    def ok(why):
        checks.append({"check": why, "ok": True})

    src = m["source"]
    if src["commit"] == "self":
        if src["repository"] != SELF_REPO:
            errors.append(f"{m['id']}: commit 'self' is only allowed for {SELF_REPO}")
        else:
            ok("source ships in this deployment (commit = deployed commit)")
    elif HEX40.match(src["commit"]):
        ok(f"source pinned to {src['commit'][:12]}")
    else:
        errors.append(f"{m['id']}: source.commit is not pinned (run --pin)")

    e = m["entry"]
    kind = e["kind"]
    for o in m["network"]["origins"]:
        if LOOPBACK_ORIGIN.match(o) and o not in GATEWAY_ORIGINS:
            errors.append(f"{m['id']}: loopback origin {o} is not allowed; the desktop may contact only the Aetherion gateway {sorted(GATEWAY_ORIGINS)}")
    if kind == "static-view":
        for p in [e["path"]] + [v["path"] for v in e["views"]]:
            try:
                exists = bool(p) and site_file(p).is_file()
            except ValueError:
                errors.append(f"{m['id']}: entry path escapes the site: {p}")
                exists = False
            (ok if exists else lambda w: cap("planned", w))(f"entry file exists: {p}")
    elif kind == "builtin":
        mod = ROOT / "os" / "js" / "apps" / f"{e['module']}.mjs"
        (ok if mod.is_file() else lambda w: cap("planned", w))(f"builtin module exists: os/js/apps/{e['module']}.mjs")
    elif kind == "external-url":
        cap("preview", "external site: not sandboxed or capability-reviewed inside AIFT-OS")
        if not (e["url"] or "").startswith("https://"):
            errors.append(f"{m['id']}: external-url must be https")
    elif kind == "local-service":
        cap("experimental", "local service: cannot be verified from the hosted site")
        if not re.match(r"^http://127\.0\.0\.1:\d+", e["url"] or ""):
            errors.append(f"{m['id']}: local-service must be a 127.0.0.1 loopback URL")
    elif kind == "native":
        cap("unavailable", "native application: not executable in the browser desktop")
    else:
        cap("planned", "no entry point")

    if m["health"]["kind"] == "content-hash":
        good, why = library_check(m["health"]["target"] or "os/data/library.json")
        (ok if good else lambda w: cap("experimental", w))(why)
    if m["health"]["kind"] == "none":
        cap("experimental", "no health-check interface")
    passed = [x for x in m["verification"]["evidence"] if x["result"] == "pass"]
    failed = [x for x in m["verification"]["evidence"] if x["result"] == "fail"]
    if not passed and m["health"]["kind"] != "builtin-selftest":
        cap("experimental", "no passing verification evidence")
    newest = max((x["date"] for x in passed), default=None)
    if newest and as_of:
        age = (datetime.date.fromisoformat(as_of) - datetime.date.fromisoformat(newest)).days
        if age > EVIDENCE_MAX_AGE_DAYS:
            cap("experimental", f"stale evidence: newest passing evidence {newest} is {age} days older than {as_of} (limit {EVIDENCE_MAX_AGE_DAYS})")
        elif age < 0:
            errors.append(f"{m['id']}: evidence dated {newest} is after the build reference date {as_of}")
    if failed and (not newest or max(x["date"] for x in failed) >= newest):
        cap("experimental", "most recent verification evidence is a failure")
    if m["api"]["aiftAppApi"] not in SUPPORTED_APP_API:
        cap("unavailable", f"incompatible: aiftAppApi {m['api']['aiftAppApi']} (shell supports {sorted(SUPPORTED_APP_API)})")
    if any(p["id"] in PRIVILEGED for p in m["permissions"]):
        cap("experimental", "privileged permission (financial/admin/actuators) requires explicit approval")
    lic = m["license"]["spdx"]
    licensing = {"spdx": lic, "asserted": lic not in ("NOASSERTION", "NONE", "UNKNOWN"), "file": m["license"]["file"]}
    checks.append({"check": f"license declared: {lic}" if licensing["asserted"] else "license not asserted (see docs/aift-os/licensing.md)", "ok": licensing["asserted"], "informational": True})

    effective = RANK[min(RANK.index(declared), RANK.index(ceiling))]
    launch = None
    if effective in ("available", "preview"):
        launch = {"builtin": "builtin", "static-view": "window", "external-url": "new-tab"}.get(kind)
    return {"declared": declared, "effective": effective, "downgraded": effective != declared,
            "launch": launch, "evidenceDate": newest, "licensing": licensing, "checks": checks}, errors


def apply_dependencies(apps: list[dict], errors: list[str]) -> None:
    """Hard dependencies cap readiness; cycles and unknown ids are errors."""
    by_id = {a["id"]: a for a in apps}
    for a in apps:
        for dep in a["requiredServices"] + a.get("optionalServices", []):
            if dep not in by_id:
                errors.append(f"{a['id']}: references unknown app {dep}")
            if dep == a["id"]:
                errors.append(f"{a['id']}: depends on itself")
    state = {}
    def visit(i, stack):
        if state.get(i) == "done":
            return
        if state.get(i) == "active":
            errors.append("dependency cycle: " + " -> ".join(stack + [i]))
            return
        state[i] = "active"
        a = by_id[i]
        for dep in a["requiredServices"]:
            if dep in by_id and dep != i:
                visit(dep, stack + [i])
                r, dr = a["readiness"], by_id[dep]["readiness"]
                if RANK.index(dr["effective"]) < RANK.index(r["effective"]):
                    r["effective"] = dr["effective"]
                    r["downgraded"] = r["effective"] != r["declared"]
                    r["checks"].append({"check": f"dependency {dep} is {dr['effective']}", "ok": False})
                    if r["effective"] not in ("available", "preview"):
                        r["launch"] = None
                else:
                    r["checks"].append({"check": f"dependency {dep} is {dr['effective']}", "ok": True})
        state[i] = "done"
    for a in apps:
        visit(a["id"], [])


def load_repo_manifest(central: dict | None, app_id: str, lock: dict, schema: dict) -> tuple[dict | None, dict]:
    """Return (repo-owned manifest or None, origin record). Never raises on bad input."""
    entry = lock.get(app_id)
    if not entry or entry.get("status") != "found":
        return None, {"origin": "central", "reason": (entry or {}).get("reason", "no repo-owned manifest recorded")}
    f = REPO_MANIFESTS / f"{app_id}.aift.app.json"
    reason = None
    try:
        raw = f.read_bytes()
        if hashlib.sha256(raw).hexdigest() != entry["sha256"]:
            reason = "repo manifest bytes do not match lock sha256"
        else:
            m = json.loads(raw)
    except (OSError, ValueError) as exc:
        reason = f"unreadable repo manifest: {exc.__class__.__name__}"
    if reason is None:
        errs = validate(m, schema) + validate_mcp(m)
        if errs:
            reason = "schema: " + "; ".join(errs[:3])
        elif m["id"] != app_id:
            reason = f"id mismatch ({m['id']})"
        elif m["source"]["repository"] != entry["repository"]:
            reason = "source.repository does not match the repository it was fetched from"
        elif m["entry"]["kind"] not in REPO_ENTRY_KINDS:
            reason = f"entry.kind {m['entry']['kind']} is reserved for reviewed central manifests"
        elif central and central["source"]["repository"] != m["source"]["repository"]:
            reason = "central manifest names a different repository"
    if reason:
        return None, {"origin": "central", "reason": f"repo-owned manifest rejected: {reason}"}
    m = json.loads(json.dumps(m))
    m["source"]["commit"] = entry["commit"]  # the commit it was fetched from is the pin
    return m, {"origin": "repository", "url": entry["url"], "sha256": entry["sha256"], "commit": entry["commit"]}


def reference_date(manifests: list[dict]) -> str | None:
    """Deterministic 'as of' date: the newest evidence date in the federation."""
    dates = [x["date"] for m in manifests for x in m.get("verification", {}).get("evidence", []) if isinstance(x, dict) and "date" in x]
    return max(dates, default=None)


def build(as_of: str | None = None) -> tuple[dict, list[str]]:
    schema = json.loads(SCHEMA.read_text(encoding="utf-8"))
    lock = json.loads(LOCK.read_text(encoding="utf-8")) if LOCK.is_file() else {}
    apps, errors, seen, central = [], [], set(), {}
    for f in sorted(MANIFESTS.glob("*.aift.app.json")):
        m = json.loads(f.read_text(encoding="utf-8"))
        errs = validate(m, schema) + validate_mcp(m)
        if f.name != f"{m.get('id')}.aift.app.json":
            errs.append(f"file name must be <id>.aift.app.json")
        if m.get("id") in central:
            errs.append("duplicate id")
        if errs:
            errors += [f"{f.name}: {x}" for x in errs]
            continue
        central[m["id"]] = m
    candidates = []
    for app_id in sorted(set(central) | {k for k, v in lock.items() if v.get("status") == "found"}):
        repo_m, origin = load_repo_manifest(central.get(app_id), app_id, lock, schema)
        m = repo_m or central.get(app_id)
        if m is None:
            errors.append(f"{app_id}: {origin['reason']} and there is no central fallback")
            continue
        candidates.append((m, origin))
    as_of = as_of or reference_date([m for m, _ in candidates])
    for m, origin in candidates:
        readiness, errs = assess(m, as_of)
        errors += errs
        readiness["manifest"] = origin
        seen.add(m["id"])
        apps.append({**m, "readiness": readiness})
    apply_dependencies(apps, errors)
    counts = {k: sum(1 for a in apps if a["readiness"]["effective"] == k) for k in reversed(RANK)}
    registry = {"schema": "aift-registry/0.1", "manifestSchema": "os/schema/aift.app.schema.json",
                "manifestVersion": "0.1", "supportedAppApi": sorted(SUPPORTED_APP_API), "asOf": as_of,
                "evidenceMaxAgeDays": EVIDENCE_MAX_AGE_DAYS, "count": len(apps), "byStatus": counts,
                "licensing": {"asserted": sum(1 for a in apps if a["readiness"]["licensing"]["asserted"]),
                              "notAsserted": sum(1 for a in apps if not a["readiness"]["licensing"]["asserted"])},
                "manifestOrigins": {"repository": sum(1 for a in apps if a["readiness"]["manifest"]["origin"] == "repository"),
                                    "central": sum(1 for a in apps if a["readiness"]["manifest"]["origin"] == "central")},
                "policy": "Effective status is computed by scripts/build_registry.py; declared status is never upgraded. Only 'launch' values open anything.",
                "apps": apps}
    return registry, errors


def render(registry: dict) -> str:
    return json.dumps(registry, indent=2, ensure_ascii=False) + "\n"


def pin() -> int:
    for f in sorted(MANIFESTS.glob("*.aift.app.json")):
        m = json.loads(f.read_text(encoding="utf-8"))
        if m["source"]["commit"] == "self":
            continue
        url = f"https://github.com/{m['source']['repository']}.git"
        out = subprocess.run(["git", "ls-remote", url, f"refs/heads/{m['source']['ref']}"], capture_output=True, text=True, timeout=60)
        sha = out.stdout.split()[0] if out.stdout.strip() else ""
        if not HEX40.match(sha):
            print(f"ERROR cannot resolve {url} {m['source']['ref']}")
            return 1
        if m["source"]["commit"] != sha:
            print(f"pin {m['id']}: {m['source']['commit'][:12]} -> {sha[:12]}")
            m["source"]["commit"] = sha
            f.write_text(json.dumps(m, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return 0


def discover() -> int:
    """Fetch repo-owned aift.app.json at each pinned commit (data only, never executed)."""
    targets = {}
    for f in sorted(MANIFESTS.glob("*.aift.app.json")):
        m = json.loads(f.read_text(encoding="utf-8"))
        if HEX40.match(m["source"]["commit"]):
            targets[m["id"]] = (m["source"]["repository"], m["source"]["commit"])
    if SOURCES.is_file():
        for s in json.loads(SOURCES.read_text(encoding="utf-8"))["sources"]:
            if not HEX40.match(s["commit"]):
                print(f"ERROR sources.json: {s['repository']} commit must be a 40-hex SHA")
                return 1
            targets[s["id"]] = (s["repository"], s["commit"])
    REPO_MANIFESTS.mkdir(parents=True, exist_ok=True)
    lock = {}
    for app_id, (repo, commit) in sorted(targets.items()):
        url = f"https://raw.githubusercontent.com/{repo}/{commit}/aift.app.json"
        rec = {"repository": repo, "commit": commit, "url": url}
        try:
            with urllib.request.urlopen(url, timeout=30) as r:
                raw = r.read(256 * 1024 + 1)
            if len(raw) > 256 * 1024:
                rec.update(status="invalid", reason="larger than 256 KiB")
            else:
                (REPO_MANIFESTS / f"{app_id}.aift.app.json").write_bytes(raw)
                rec.update(status="found", sha256=hashlib.sha256(raw).hexdigest())
        except urllib.error.HTTPError as exc:
            rec.update(status="absent" if exc.code == 404 else "error", reason=f"HTTP {exc.code} at pinned commit")
        except Exception as exc:  # network failure: record, fall back to central
            rec.update(status="error", reason=exc.__class__.__name__)
        lock[app_id] = rec
        print(f"{app_id}: {rec['status']} {rec.get('reason', '')}")
    LOCK.write_text(json.dumps(lock, indent=2) + "\n", encoding="utf-8")
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--pin", action="store_true")
    ap.add_argument("--discover", action="store_true")
    ap.add_argument("--as-of", help="reference date for stale-evidence checks (default: newest evidence date)")
    a = ap.parse_args(argv)
    if a.pin and pin():
        return 1
    if a.discover and discover():
        return 1
    registry, errors = build(a.as_of)
    for e in errors:
        print(f"ERROR {e}")
    if errors:
        print(f"Registry build failed with {len(errors)} error(s).")
        return 1
    text = render(registry)
    if a.check:
        if not REGISTRY.is_file() or REGISTRY.read_text(encoding="utf-8") != text:
            print("ERROR os/data/registry.json is stale; run: python scripts/build_registry.py")
            return 1
        print(f"Registry OK: {registry['count']} manifests valid, registry.json current {registry['byStatus']}")
        return 0
    REGISTRY.parent.mkdir(parents=True, exist_ok=True)
    REGISTRY.write_text(text, encoding="utf-8")
    print(f"Wrote {REGISTRY.relative_to(ROOT)}: {registry['count']} apps {registry['byStatus']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
