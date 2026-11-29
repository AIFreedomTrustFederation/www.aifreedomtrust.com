#!/usr/bin/env python3
"""Pin read-only Federation data collections into the desktop.

Each collection copies selected files from a checkout of one Federation
repository *at an exact commit* into os/content/<collection>/ and writes
os/data/<collection>.json (same format as os/data/library.json) with a SHA-256
per file. Apps verify every file against its pin before showing it. Files are
data, except the AetherCoin reference policy module, which is a pure function
module reviewed in the PR diff and imported only after its hash verifies.

  python scripts/pin_federation_data.py --src /path/to/clones      # re-pin all
  python scripts/pin_federation_data.py --check                    # CI
"""
import argparse, hashlib, json, re, shutil, subprocess, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ORG = "AIFreedomTrustFederation"
COLLECTIONS = {
    "booksmith": {"repo": "BookSmith-Federation-OS", "title": "BookSmith Federation OS documentation",
                  "files": ["README.md", "docs/ARCHITECTURE.md", "docs/ROADMAP.md",
                            "docs/REPOSITORY-HIERARCHY.md", "docs/aift-universal-os-alignment.md", "docs/manual/README.md"]},
    "genesis": {"repo": "AIFT-Genesis", "title": "AIFT-Genesis JSON Schemas", "glob": "schemas/*.json"},
    "aethercoin": {"repo": "Aether_Coin_biozonecurrency", "title": "AetherCoin (Biozoe) protocol reference",
                   "files": ["protocol/genesis.seed.json", "protocol/reference/biozoe-policy.mjs", "protocol/simulation/biozoe-sim.mjs"]},
    "mysterion": {"repo": "mobox", "title": "Federation knowledge index (public-safe registries only)",
                  "files": ["federation/index/concepts.json", "federation/index/agents.json",
                            "federation/index/implementations.json", "federation/index/repositories.json"]},
    "forge": {"repo": "AIFT-Forge", "title": "AIFT-Forge product manifests and packages",
              "files": ["aift-forge-manifest.json", "aift-ai-manifest.json", "aift-root-manifest.json", "package.json"],
              "glob": ["apps/*/package.json", "packages/*/package.json"]},
}


def sha256(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def doc_id(rel: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", rel.lower()).strip("-")


def title_of(rel: str, data: bytes) -> str:
    if rel.endswith(".md"):
        for line in data.decode("utf-8", "replace").splitlines():
            m = re.match(r"^#\s+(.+)", line)
            if m:
                return m.group(1).strip()
    if rel.endswith(".json"):
        try:
            j = json.loads(data)
            if isinstance(j, dict):
                for k in ("title", "name", "description"):
                    if isinstance(j.get(k), str) and len(j[k]) < 90:
                        return j[k]
        except ValueError:
            pass
    return rel


def pin_one(name: str, spec: dict, src: Path) -> None:
    repo_dir = src / spec["repo"]
    commit = subprocess.run(["git", "rev-parse", "HEAD"], cwd=repo_dir, capture_output=True, text=True, check=True).stdout.strip()
    tracked = set(subprocess.run(["git", "ls-files"], cwd=repo_dir, capture_output=True, text=True, check=True).stdout.split("\n"))
    files = list(spec.get("files", []))
    globs = spec.get("glob", [])
    for g in [globs] if isinstance(globs, str) else globs:
        files += sorted(str(p.relative_to(repo_dir)) for p in repo_dir.glob(g) if str(p.relative_to(repo_dir)) in tracked)
    content = ROOT / "os" / "content" / name
    if content.exists():
        shutil.rmtree(content)
    docs = []
    for rel in files:
        if rel not in tracked:
            raise SystemExit(f"{name}: {rel} is not tracked at {commit}")
        data = (repo_dir / rel).read_bytes()
        (content / rel).parent.mkdir(parents=True, exist_ok=True)
        (content / rel).write_bytes(data)
        docs.append({"id": doc_id(rel), "path": rel, "title": title_of(rel, data), "bytes": len(data), "sha256": sha256(data),
                     "sourceUrl": f"https://github.com/{ORG}/{spec['repo']}/blob/{commit}/{rel}",
                     "rawUrl": f"https://raw.githubusercontent.com/{ORG}/{spec['repo']}/{commit}/{rel}"})
    index = {"schema": "aift-pinned-collection/0.1", "collection": name, "title": spec["title"],
             "source": {"repository": f"{ORG}/{spec['repo']}", "commit": commit},
             "contentRoot": f"os/content/{name}/", "documents": docs}
    (ROOT / "os" / "data" / f"{name}.json").write_text(json.dumps(index, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"pinned {name}: {len(docs)} files from {spec['repo']}@{commit[:12]}")


def check() -> int:
    bad = 0
    for name in COLLECTIONS:
        idx = json.loads((ROOT / "os" / "data" / f"{name}.json").read_text(encoding="utf-8"))
        if not re.fullmatch(r"[0-9a-f]{40}", idx["source"]["commit"]):
            print(f"ERROR {name}: source commit is not a 40-hex SHA"); bad += 1
        root = ROOT / idx["contentRoot"]
        listed = set()
        for d in idx["documents"]:
            p = root / d["path"]
            listed.add(p.resolve())
            if not p.is_file() or sha256(p.read_bytes()) != d["sha256"]:
                print(f"ERROR {name}: {d['path']} does not match its pinned SHA-256"); bad += 1
        extra = [p for p in root.rglob("*") if p.is_file() and p.resolve() not in listed]
        for p in extra:
            print(f"ERROR {name}: unpinned file {p.relative_to(ROOT)}"); bad += 1
        if not bad:
            print(f"Collection OK: {name} {len(idx['documents'])} files @ {idx['source']['commit'][:12]}")
    return 1 if bad else 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--src", type=Path)
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args(argv)
    if a.check:
        return check()
    if not a.src:
        ap.error("--src or --check required")
    for name, spec in COLLECTIONS.items():
        pin_one(name, spec, a.src)
    return check()


if __name__ == "__main__":
    sys.exit(main())
