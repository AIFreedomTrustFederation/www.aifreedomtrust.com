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
"""
import argparse, hashlib, json, re, subprocess, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCHEMA = ROOT / "os" / "schema" / "aift.app.schema.json"
MANIFESTS = ROOT / "federation" / "manifests"
REGISTRY = ROOT / "os" / "data" / "registry.json"
LIBRARY = ROOT / "os" / "data" / "library.json"
SELF_REPO = "AIFreedomTrustFederation/www.aifreedomtrust.com"
RANK = ["unavailable", "planned", "experimental", "preview", "available"]
HEX40 = re.compile(r"^[0-9a-f]{40}$")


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


def library_check() -> tuple[bool, str]:
    index = json.loads(LIBRARY.read_text(encoding="utf-8"))
    for doc in index["documents"]:
        p = ROOT / index["contentRoot"] / doc["path"]
        if not p.is_file() or hashlib.sha256(p.read_bytes()).hexdigest() != doc["sha256"]:
            return False, f"pinned document mismatch: {doc['path']}"
    return True, f"{len(index['documents'])} documents match {index['source']['commit'][:12]}"


def assess(m: dict) -> tuple[dict, list[str]]:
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
        good, why = library_check()
        (ok if good else lambda w: cap("experimental", w))(why)
    if m["health"]["kind"] == "none":
        cap("experimental", "no health-check interface")
    passed = [x for x in m["verification"]["evidence"] if x["result"] == "pass"]
    if not passed and m["health"]["kind"] != "builtin-selftest":
        cap("experimental", "no passing verification evidence")
    if any(p["id"] in ("financial", "admin", "device.actuators") for p in m["permissions"]):
        cap("experimental", "privileged permission (financial/admin/actuators) requires explicit approval")

    effective = RANK[min(RANK.index(declared), RANK.index(ceiling))]
    launch = None
    if effective in ("available", "preview"):
        launch = {"builtin": "builtin", "static-view": "window", "external-url": "new-tab"}.get(kind)
    return {"declared": declared, "effective": effective, "downgraded": effective != declared,
            "launch": launch, "checks": checks}, errors


def build() -> tuple[dict, list[str]]:
    schema = json.loads(SCHEMA.read_text(encoding="utf-8"))
    apps, errors, seen = [], [], set()
    for f in sorted(MANIFESTS.glob("*.aift.app.json")):
        m = json.loads(f.read_text(encoding="utf-8"))
        errs = validate(m, schema)
        if f.name != f"{m.get('id')}.aift.app.json":
            errs.append(f"file name must be <id>.aift.app.json")
        if m.get("id") in seen:
            errs.append("duplicate id")
        seen.add(m.get("id"))
        if errs:
            errors += [f"{f.name}: {x}" for x in errs]
            continue
        readiness, errs = assess(m)
        errors += errs
        apps.append({**m, "readiness": readiness})
    for a in apps:
        for dep in a["requiredServices"]:
            if dep not in seen:
                errors.append(f"{a['id']}: requiredServices references unknown app {dep}")
    counts = {k: sum(1 for a in apps if a["readiness"]["effective"] == k) for k in reversed(RANK)}
    registry = {"schema": "aift-registry/0.1", "manifestSchema": "os/schema/aift.app.schema.json",
                "manifestVersion": "0.1", "count": len(apps), "byStatus": counts,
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


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--pin", action="store_true")
    a = ap.parse_args(argv)
    if a.pin and pin():
        return 1
    registry, errors = build()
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
