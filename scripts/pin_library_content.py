#!/usr/bin/env python3
"""Pin canonical Covenant Library documents from AI-Freedom-Trust into the desktop.

Copies selected Markdown files from a checkout of AIFreedomTrustFederation/
AI-Freedom-Trust at an exact commit into os/content/ai-freedom-trust/ and
writes os/data/library.json with a SHA-256 per document. The desktop verifies
every document against that hash before rendering it.

  python scripts/pin_library_content.py --source ../AI-Freedom-Trust      # re-pin
  python scripts/pin_library_content.py --check                          # CI
"""
import argparse, hashlib, json, re, shutil, subprocess, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONTENT = ROOT / "os" / "content" / "ai-freedom-trust"
INDEX = ROOT / "os" / "data" / "library.json"
REPO = "AIFreedomTrustFederation/AI-Freedom-Trust"
DOCUMENTS = (
    "README.md", "GOVERNANCE.md", "IDENTITY.md", "ECONOMY.md", "ONTOLOGY.md",
    "TOPOLOGY.md", "TREE_OF_LIFE.md", "HOLOGRAPHIC_PRINCIPLE.md", "LIVING_ATLAS.md",
    "MISSION_SYSTEM.md", "SOP-ALOHA-001.md",
    "docs/holographic-trust-architecture.md",
    "docs/constitutional-chapter-holographic-trusts.md",
    "docs/aetherion-genesis-whitepaper-alpha.md",
)


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def title_of(text: str, fallback: str) -> str:
    for line in text.splitlines():
        m = re.match(r"^#\s+(.+)", line)
        if m:
            return m.group(1).strip()
    return fallback


def pin(source: Path) -> int:
    commit = subprocess.run(["git", "rev-parse", "HEAD"], cwd=source, capture_output=True, text=True, check=True).stdout.strip()
    if CONTENT.exists():
        shutil.rmtree(CONTENT)
    docs = []
    for rel in DOCUMENTS:
        data = (source / rel).read_bytes()
        target = CONTENT / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        text = data.decode("utf-8")
        docs.append({
            "id": re.sub(r"[^a-z0-9]+", "-", rel.lower().removesuffix(".md")).strip("-"),
            "path": rel,
            "title": title_of(text, rel),
            "bytes": len(data),
            "sha256": sha256(data),
            "sourceUrl": f"https://github.com/{REPO}/blob/{commit}/{rel}",
            "rawUrl": f"https://raw.githubusercontent.com/{REPO}/{commit}/{rel}",
        })
    INDEX.parent.mkdir(parents=True, exist_ok=True)
    INDEX.write_text(json.dumps({
        "schema": "aift-library-index/0.1",
        "source": {"repository": REPO, "ref": "main", "commit": commit},
        "contentRoot": "os/content/ai-freedom-trust/",
        "documents": docs,
    }, indent=2) + "\n", encoding="utf-8")
    print(f"Pinned {len(docs)} documents from {REPO}@{commit}")
    return 0


def check() -> int:
    index = json.loads(INDEX.read_text(encoding="utf-8"))
    failures = []
    if not re.fullmatch(r"[0-9a-f]{40}", index["source"]["commit"]):
        failures.append("library source commit is not a 40-hex SHA")
    listed = set()
    for doc in index["documents"]:
        path = CONTENT / doc["path"]
        listed.add(path.resolve())
        if not path.is_file():
            failures.append(f"missing pinned document: {doc['path']}")
        elif sha256(path.read_bytes()) != doc["sha256"]:
            failures.append(f"hash mismatch: {doc['path']}")
        if index["source"]["commit"] not in doc["sourceUrl"]:
            failures.append(f"sourceUrl not pinned to commit: {doc['path']}")
    extra = [p for p in CONTENT.rglob("*") if p.is_file() and p.resolve() not in listed]
    failures += [f"unlisted file in content root: {p.relative_to(ROOT)}" for p in extra]
    for f in failures:
        print(f"ERROR {f}")
    if failures:
        return 1
    print(f"Library pin OK: {len(index['documents'])} documents match {index['source']['repository']}@{index['source']['commit'][:12]}")
    return 0


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--source", type=Path)
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args()
    sys.exit(check() if a.check or not a.source else pin(a.source))
