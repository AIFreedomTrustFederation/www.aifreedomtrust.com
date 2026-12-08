#!/usr/bin/env python3
"""AIFT Federation MCP gateway — two-account acceptance script (aift-mcp/0.1).

Verifies the *deployed behavior* of https://aift-mcp-gateway.aifreedomtrust.workers.dev
(or a local `wrangler dev` instance) end to end, using only the Python stdlib:

  * two independent test accounts (A and B), registered through the public API;
  * the full Booksmith author lifecycle over MCP tools/call (book, chapters,
    propose -> review -> accept with the optimistic hash check, conflict with a
    fresh current record, citations, sources, figures, exports);
  * real artifact downloads with sha256 verification and zipfile integrity
    checks for epub/docx, PDF structure checks, illustrations embedded in every format;
  * Aetherion conversation (scoped tool actions) and the served web app (CSP);
  * the security negatives: anonymous rejected, malformed token rejected,
    cross-tenant access denied, revoked token rejected, deleted account gone;
  * account cleanup: both accounts are deleted (with password confirmation).

Exit code 0 = every check passed. Any failure prints the failing check and exits 1.
Usage:
  python3 scripts/mcp_acceptance.py --base http://127.0.0.1:8787
  python3 scripts/mcp_acceptance.py --base https://aift-mcp-gateway.aifreedomtrust.workers.dev --expect-commit <40-hex sha>
"""
import argparse
import base64
import hashlib
import json
import secrets
import sys
import time
import urllib.error
import urllib.request
import uuid
import zipfile
import io
import re

# 64x48 baseline JPEG (author illustration fixture; same bytes as the unit-test fixture).
FIXTURE_JPEG_B64 = "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAwAEADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDzCiiisT58KK67wD4Ok8USzSzTNb2MDKGdUyZCeSqnoDjqecZXg5r2zR9B0vRlA0yxggYKV8wLlyCckFz8xGfU9h6V5eMzWlhZciXNL+up6eDyupiY87donzLRX0/qmk6fqsXl6lZwXKhWVTIgJUHrtPVT05GDwK8e+IngUaDE2pabIz2DS7WhKkmAHp83dc5GTgjKjknNThM4pYiShJcrfzKxeU1MPFzi+ZI4GiiivWPKCiiigD6a8NaYNG0CxsAFDQRAPtYkFzy5BPOCxJ/GtKqWiahHqukWd/FtC3ESyFVfcFJHK59Qcg+4q7X55VcnNue99fU+/pqKglDa2gVFd28V3aTW1wu+GZGjkXJGVIwRkc9DUtNmkjhieWZ1jiRSzOxwFA5JJ7CoV76Fu1tT5d1G0ksNQubOYq0tvK0TFTkEqSDj24qvVvVrz+0NVvb3Z5f2mZ5tmc7dzE4z361Ur9EhflXNufn87cz5dgoooqiTvvhv42j0FZLDVWnewdgYmX5hASfm467TnJx0I4BJNe02tzBdwLPaTRTwvnbJE4ZTg4OCOOor5YqxY3t3YSmWxuZ7aUrtLwyFCR1xkduB+VePjcohiJOpB8re/Znr4PNp4eKpzV0vvPqKaSOGJ5ZnWOJFLM7HAUDkknsK8m+JPjuC8tJdJ0SWUqXK3FwhASRMcqp6kEnk8dO4Nec3+pX2obPt97c3Xl52efKz7c9cZPHQflVSoweTQoTVSo+Zr7isXnE60XCmrJ/eFFFFe2eMf//Z"


class Check:
    def __init__(self):
        self.results = []

    def record(self, name, ok, detail=""):
        self.results.append({"name": name, "ok": bool(ok), "detail": str(detail)[:400]})
        mark = "PASS" if ok else "FAIL"
        print(f"[{mark}] {name}" + (f" — {detail}" if detail and not ok else ""))
        return ok

    @property
    def passed(self):
        return sum(1 for r in self.results if r["ok"])

    @property
    def failed(self):
        return sum(1 for r in self.results if not r["ok"])


USER_AGENT = "aift-mcp-acceptance/1.0 (+https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com)"


class Client:
    def __init__(self, base):
        self.base = base.rstrip("/")

    def request(self, method, path, body=None, token=None, timeout=30):
        url = self.base + path
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(url, data=data, method=method)
        req.add_header("content-type", "application/json")
        # Cloudflare Browser Integrity Check answers the default "Python-urllib"
        # User-Agent with 403 / error 1010 on workers.dev, so identify the client.
        req.add_header("user-agent", USER_AGENT)
        if token:
            req.add_header("authorization", f"Bearer {token}")
        try:
            with urllib.request.urlopen(req, timeout=timeout) as res:
                raw = res.read().decode()
                return res.status, (json.loads(raw) if raw else None)
        except urllib.error.HTTPError as e:
            raw = e.read().decode()
            try:
                return e.code, (json.loads(raw) if raw else None)
            except json.JSONDecodeError:
                return e.code, {"raw": raw[:200]}

    def rpc(self, token, method, params=None, msg_id=None, timeout=30):
        body = {"jsonrpc": "2.0", "id": msg_id if msg_id is not None else str(uuid.uuid4()), "method": method}
        if params is not None:
            body["params"] = params
        return self.request("POST", "/mcp/booksmith", body, token, timeout)

    def call_tool(self, token, name, arguments, expect_ok=True):
        status, body = self.rpc(token, "tools/call", {"name": name, "arguments": arguments})
        if status != 200:
            return status, None, body
        result = (body or {}).get("result", {})
        if result.get("isError"):
            return 200, None, result.get("structuredContent", {})
        return 200, result.get("structuredContent"), None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", required=True)
    ap.add_argument("--expect-commit", nargs="?", const=True, default=None,
                    help="require /health to report a 40-hex commit; with a value, require exactly that commit")
    ap.add_argument("--keep-accounts", action="store_true", help="do not delete the test accounts at the end")
    args = ap.parse_args()

    c = Client(args.base)
    checks = Check()
    run_tag = f"acc-{int(time.time())}-{secrets.token_hex(3)}"

    # --- 1. Health and provenance ------------------------------------------
    status, health = c.request("GET", "/health")
    checks.record("health endpoint answers", status == 200 and health.get("status") == "ok"
                  and health.get("service") == "aift-mcp-gateway", f"status={status} body={health}")
    if args.expect_commit:
        commit = (health or {}).get("sourceCommit", "")
        checks.record("health reports the deployed commit", len(commit) == 40 and all(ch in "0123456789abcdef" for ch in commit), commit)
        if isinstance(args.expect_commit, str):
            checks.record("health reports exactly the expected commit", commit == args.expect_commit, f"reported={commit} expected={args.expect_commit}")
    else:
        checks.record("health reports sourceCommit field", isinstance((health or {}).get("sourceCommit"), str), (health or {}).get("sourceCommit"))

    # --- 2. Security negatives first: anonymous and malformed tokens -------
    status, body = c.rpc(None, "ping")
    checks.record("anonymous JSON-RPC is rejected (401)", status == 401, f"status={status}")
    status, body = c.request("POST", "/mcp/booksmith", {"jsonrpc": "2.0", "id": "x", "method": "ping"}, token="not-a-real-token-at-all-1234567890")
    checks.record("malformed bearer token is rejected (401)", status == 401, f"status={status} body={body}")

    # --- 3. Two independent accounts ----------------------------------------
    pw_a = secrets.token_urlsafe(12)
    pw_b = secrets.token_urlsafe(12)
    user_a, user_b = f"{run_tag}-a", f"{run_tag}-b"
    status, body = c.request("POST", "/accounts/v1/register", {"username": user_a, "password": pw_a})
    checks.record("account A registers", status == 201 and body.get("username") == user_a, f"status={status}")
    status, body = c.request("POST", "/accounts/v1/register", {"username": user_b, "password": pw_b})
    checks.record("account B registers", status == 201 and body.get("username") == user_b, f"status={status}")
    status, body = c.request("POST", "/accounts/v1/login", {"username": user_a, "password": "wrong-password-!!"})
    checks.record("wrong password is rejected", status == 401, f"status={status}")

    status, session_a = c.request("POST", "/accounts/v1/login", {"username": user_a, "password": pw_a})
    checks.record("account A logs in", status == 200 and session_a.get("audience") == "aift-mcp" and "booksmith:write" in session_a.get("scopes", []), f"status={status}")
    status, session_b = c.request("POST", "/accounts/v1/login", {"username": user_b, "password": pw_b})
    checks.record("account B logs in", status == 200 and session_b.get("audience") == "aift-mcp", f"status={status}")
    token_a, token_b = session_a["token"], session_b["token"]

    # --- 4. MCP protocol -----------------------------------------------------
    status, body = c.rpc(token_a, "initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "aift-acceptance"}})
    init_ok = status == 200 and (body or {}).get("result", {}).get("protocolVersion") == "2025-06-18" \
        and body["result"]["serverInfo"]["name"] == "aift-mcp-gateway"
    checks.record("initialize negotiates 2025-06-18", init_ok, f"status={status} body={body}")

    status, body = c.rpc(token_a, "ping")
    checks.record("ping answers {}", status == 200 and (body or {}).get("result") == {}, f"status={status}")

    status, body = c.rpc(token_a, "tools/list")
    tools = (body or {}).get("result", {}).get("tools", [])
    checks.record("tools/list returns the 20 typed tools", status == 200 and len(tools) == 20, f"count={len(tools)}")
    checks.record("tools carry scope annotations", all(t.get("annotations", {}).get("requiredScopes") for t in tools))

    status, body = c.rpc(token_a, "tools/call", {"name": "booksmith.format_c_drive", "arguments": {}})
    checks.record("unknown tool is a -32602 protocol error", status == 400 and (body or {}).get("error", {}).get("code") == -32602, f"status={status} body={body}")

    status, body = c.rpc(token_a, "resources/list")
    checks.record("unsupported method is -32601", status == 400 and (body or {}).get("error", {}).get("code") == -32601, f"body={body}")

    # --- 5. Account A: full authoring lifecycle ------------------------------
    status, book_a, err = c.call_tool(token_a, "booksmith.create_book", {"title": "Acceptance Journey", "description": "A two-account acceptance book."})
    checks.record("A creates a private book", status == 200 and book_a and book_a.get("slug") == "acceptance-journey", f"err={err}")
    book_slug = book_a["slug"]

    status, ch, err = c.call_tool(token_a, "booksmith.create_chapter", {"bookSlug": book_slug, "title": "First Light", "text": "The green now shines.\n\nA second paragraph."})
    checks.record("A creates a chapter", status == 200 and ch and ch.get("chapterSlug") == "first-light", f"err={err}")

    status, got, err = c.call_tool(token_a, "booksmith.get_chapter", {"bookSlug": book_slug, "chapterSlug": "first-light"})
    expected_hash = hashlib.sha256("The green now shines.\n\nA second paragraph.".encode()).hexdigest()
    checks.record("chapter hash matches sha256 of text", status == 200 and got and got.get("hash") == expected_hash and got.get("words") == 7, f"err={err} got={got}")

    status, rev1, err = c.call_tool(token_a, "booksmith.propose_revision", {"bookSlug": book_slug, "chapterSlug": "first-light", "text": "The green now shines brighter.\n\nA second paragraph.", "note": "sharpen"})
    checks.record("A proposes a revision", status == 200 and rev1 and rev1["revision"]["status"] == "proposed" and rev1["revision"]["baseHash"] == expected_hash, f"err={err}")

    status, rev2, err = c.call_tool(token_a, "booksmith.propose_revision", {"bookSlug": book_slug, "chapterSlug": "first-light", "text": "A competing proposal."})
    checks.record("A proposes a competing revision", status == 200 and rev2 and rev2["revision"]["status"] == "proposed", f"err={err}")

    status, accepted, err = c.call_tool(token_a, "booksmith.accept_revision", {"bookSlug": book_slug, "revisionId": rev1["revision"]["id"]})
    checks.record("A accepts revision 1 (author consent)", status == 200 and accepted and accepted["revision"]["status"] == "accepted", f"err={err}")

    status, none, conflict = c.call_tool(token_a, "booksmith.accept_revision", {"bookSlug": book_slug, "revisionId": rev2["revision"]["id"]})
    fresh = conflict.get("current", {}) if isinstance(conflict, dict) else {}
    checks.record("stale revision conflicts with BOOKSMITH_CONFLICT + current", none is None and conflict.get("code") == "BOOKSMITH_CONFLICT"
                  and fresh.get("text") == "The green now shines brighter.\n\nA second paragraph.", f"conflict={conflict}")

    status, review, err = c.call_tool(token_a, "booksmith.review_revision", {"bookSlug": book_slug, "revisionId": rev2["revision"]["id"]})
    checks.record("review reports baseChanged after conflict", status == 200 and review and review["revision"]["baseChanged"] is True, f"err={err}")

    status, reaccepted, err = c.call_tool(token_a, "booksmith.accept_revision", {"bookSlug": book_slug, "revisionId": rev2["revision"]["id"], "expectedBaseHash": review["revision"]["currentHash"]})
    checks.record("A re-accepts with the fresh hash", status == 200 and reaccepted and reaccepted["revision"]["status"] == "accepted", f"err={err}")

    # sources, citations, figures
    status, src, err = c.call_tool(token_a, "booksmith.add_source", {"bookSlug": book_slug, "title": "Canopy study notes", "text": "The regenerative canopy study measured moisture across four seasons."})
    checks.record("A adds a source", status == 200 and src and src["source"]["words"] == 9, f"err={err}")
    status, found, err = c.call_tool(token_a, "booksmith.search_sources", {"q": "canopy"})
    checks.record("A searches sources", status == 200 and found and len(found["results"]) == 1, f"err={err}")
    status, cit, err = c.call_tool(token_a, "booksmith.manage_citations", {"action": "add", "bookSlug": book_slug, "key": "canopy2026", "sourceId": src["source"]["id"]})
    checks.record("A adds a citation", status == 200 and cit and cit["citation"]["key"] == "canopy2026", f"err={err}")
    status, cits, err = c.call_tool(token_a, "booksmith.manage_citations", {"action": "list", "bookSlug": book_slug})
    checks.record("A lists citations", status == 200 and cits and len(cits["citations"]) == 1, f"err={err}")
    status, fig, err = c.call_tool(token_a, "booksmith.prepare_figure", {"bookSlug": book_slug, "caption": "Canopy cross-section", "description": "Ink cross-section with a green heart.", "chapterSlug": "first-light"})
    checks.record("A prepares a figure brief (awaiting image)", status == 200 and fig and fig["figure"]["status"] == "awaiting-image", f"err={err}")
    fig_id = (fig or {}).get("figure", {}).get("id", "")
    status, att, err = c.call_tool(token_a, "booksmith.attach_figure_image", {"bookSlug": book_slug, "figureId": fig_id, "imageBase64": FIXTURE_JPEG_B64})
    img = ((att or {}).get("figure") or {}).get("image") or {}
    checks.record("A attaches an illustration (JPEG validated, sha256 recorded)", status == 200 and att and att["figure"]["status"] == "illustrated"
                  and img.get("width") == 64 and img.get("sha256") == hashlib.sha256(base64.b64decode(FIXTURE_JPEG_B64)).hexdigest(), f"err={err} att={att}")
    status, _, err = c.call_tool(token_a, "booksmith.attach_figure_image", {"bookSlug": book_slug, "figureId": fig_id, "imageBase64": base64.b64encode(b"GIF89a" * 20).decode()})
    checks.record("non-JPEG illustration is rejected", err and err.get("code") == "unsupported_image", f"err={err}")
    status, figs, err = c.call_tool(token_a, "booksmith.list_figures", {"bookSlug": book_slug})
    checks.record("A lists figures with image metadata", status == 200 and figs and len(figs["figures"]) == 1 and figs["figures"][0]["image"], f"err={err}")

    status, cur, err = c.call_tool(token_a, "booksmith.get_chapter", {"bookSlug": book_slug, "chapterSlug": "first-light"})
    status, saved, err = c.call_tool(token_a, "booksmith.save_chapter", {"bookSlug": book_slug, "chapterSlug": "first-light", "text": cur["text"] + "\n\nEdited in the editor.", "expectedHash": cur["hash"]})
    checks.record("A saves an edit with the expected hash", status == 200 and saved and saved["chapter"]["previousHash"] == cur["hash"], f"err={err}")
    status, _, conflict = c.call_tool(token_a, "booksmith.save_chapter", {"bookSlug": book_slug, "chapterSlug": "first-light", "text": "stale", "expectedHash": cur["hash"]})
    checks.record("stale save conflicts with the fresh current record", conflict and conflict.get("code") == "BOOKSMITH_CONFLICT"
                  and conflict.get("current", {}).get("hash") == (saved or {}).get("chapter", {}).get("hash"), f"conflict={conflict}")

    # --- 6. Exports ------------------------------------------------------------
    jpeg_bytes = base64.b64decode(FIXTURE_JPEG_B64)
    for fmt, mime in (("markdown", "text/markdown"), ("epub", "application/epub+zip"), ("docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"), ("pdf", "application/pdf")):
        status, job, err = c.call_tool(token_a, "booksmith.request_export", {"bookSlug": book_slug, "format": fmt})
        ok = status == 200 and job and job["job"]["status"] == "succeeded" and job["job"]["artifact"]["mimeType"] == mime
        checks.record(f"export {fmt} job succeeds", ok, f"err={err}")
        if not ok:
            continue
        status, dl, err = c.call_tool(token_a, "booksmith.download_export", {"jobId": job["job"]["id"]})
        if not (status == 200 and dl and dl["file"]["sha256"] == job["job"]["artifact"]["sha256"]):
            checks.record(f"download {fmt} matches recorded sha256", False, f"err={err}")
            continue
        raw = base64.b64decode(dl["file"]["base64"])
        digest = hashlib.sha256(raw).hexdigest()
        ok = digest == job["job"]["artifact"]["sha256"] and len(raw) == job["job"]["artifact"]["sizeBytes"]
        detail = ""
        if fmt == "pdf":
            txt = raw.decode("latin1")
            m = re.search(r"startxref\n(\d+)\n%%EOF\n?$", txt)
            ok = ok and txt.startswith("%PDF-1.4") and m is not None and txt[int(m.group(1)):int(m.group(1)) + 4] == "xref" \
                and "/Filter /DCTDecode" in txt and jpeg_bytes in raw
            detail = f"pdf bytes={len(raw)} startxref={'ok' if m else 'missing'}"
        elif fmt == "markdown":
            ok = ok and "data:image/jpeg;base64," in raw.decode("utf8")
        if fmt in ("epub", "docx"):
            try:
                zf = zipfile.ZipFile(io.BytesIO(raw))
                bad = zf.testzip()
                ok = ok and bad is None and (fmt != "epub" or zf.namelist()[0] == "mimetype") \
                    and any(zf.read(n) == jpeg_bytes for n in zf.namelist() if n.endswith((".jpg", ".jpeg")))
                detail = f"zip entries={len(zf.namelist())} bad={bad}"
            except Exception as e:  # noqa: BLE001
                ok = False
                detail = f"zip error: {e}"
        checks.record(f"download {fmt} verifies (sha256, size, structure, embedded illustration)", ok, detail)

    # --- 6b. Aetherion conversation and the web app ------------------------------
    def converse(token, message, ctx):
        return c.request("POST", "/aetherion/v1/message", {"message": message, "context": ctx}, token=token)
    status, r = converse(None, "help", {})
    checks.record("Aetherion requires a bearer token (401)", status == 401, f"status={status}")
    ctx = {}
    status, r = converse(token_a, "create a book called Aetherion Notebook", ctx)
    ctx = (r or {}).get("context", {})
    checks.record("Aetherion creates a book via a scoped tool", status == 200 and ctx.get("bookSlug") == "aetherion-notebook"
                  and r["engine"]["llm"] is False and r["actions"] == [{"tool": "booksmith.create_book", "ok": True}], f"status={status} r={r}")
    status, r = converse(token_a, "add a chapter called Opening", ctx)
    status, r = converse(token_a, "write in opening: Aetherion wrote this line with the author.", ctx)
    checks.record("Aetherion writes into a chapter (expected-hash save)", status == 200 and "now has 7 words" in (r or {}).get("reply", ""), f"r={r}")
    status, r = converse(token_a, "export as pdf", ctx)
    checks.record("Aetherion exports a PDF job", status == 200 and (r or {}).get("jobId"), f"r={r}")
    status, html = None, None
    try:
        with urllib.request.urlopen(urllib.request.Request(c.base + "/", headers={"user-agent": USER_AGENT}), timeout=30) as res:
            status, html, csp = res.status, res.read().decode(), res.headers.get("content-security-policy", "")
    except Exception as e:  # noqa: BLE001
        csp = f"error {e}"
    checks.record("web app is served with a strict CSP", status == 200 and "Booksmith AI" in (html or "") and "script-src 'self'" in csp
                  and "frame-ancestors 'none'" in csp, f"status={status} csp={csp}")

    # --- 7. Cross-tenant isolation ---------------------------------------------
    status, b_books, err = c.call_tool(token_b, "booksmith.list_books", {})
    checks.record("B lists only their own (empty) workspace", status == 200 and b_books and b_books["books"] == [], f"err={err}")
    status, _, err = c.call_tool(token_b, "booksmith.get_figure", {"bookSlug": book_slug, "figureId": fig_id})
    checks.record("B cannot read A's illustration", err and err.get("code") == "book_not_found", f"err={err}")
    status, r = converse(token_b, "list my books", {})
    checks.record("Aetherion for B sees none of A's books", status == 200 and "library is empty" in (r or {}).get("reply", ""), f"r={r}")
    status, _, err = c.call_tool(token_b, "booksmith.get_book", {"bookSlug": book_slug})
    checks.record("B cannot read A's book", err and err.get("code") == "book_not_found", f"err={err}")
    status, _, err = c.call_tool(token_b, "booksmith.accept_revision", {"bookSlug": book_slug, "revisionId": rev1["revision"]["id"]})
    checks.record("B cannot touch A's revisions", err and err.get("code") == "book_not_found", f"err={err}")
    status, _, err = c.call_tool(token_b, "booksmith.search_sources", {"q": "canopy"})
    checks.record("B's source search excludes A's sources", status == 200 and _ == [] or err is None and len(_["results"]) == 0, f"res={_}")
    status, b_book, err = c.call_tool(token_b, "booksmith.create_book", {"title": "B Own Book"})
    checks.record("B creates their own book", status == 200 and b_book and b_book["slug"] == "b-own-book", f"err={err}")

    # --- 8. Token lifecycle: revoke, re-login, delete ---------------------------
    status, body = c.request("POST", "/accounts/v1/logout", {}, token=token_a)
    checks.record("A logs out (token revoked)", status == 200 and body.get("revoked") is True, f"status={status}")
    status, body = c.rpc(token_a, "ping")
    checks.record("revoked token is rejected", status == 401 and (body or {}).get("code") == "token_revoked", f"status={status} body={body}")
    status, session_a2 = c.request("POST", "/accounts/v1/login", {"username": user_a, "password": pw_a})
    token_a2 = session_a2["token"] if status == 200 else None
    checks.record("A logs in again with a fresh token", status == 200 and token_a2, f"status={status}")

    if not args.keep_accounts:
        status, body = c.request("POST", "/accounts/v1/delete", {"password": pw_b}, token=token_b)
        checks.record("B deletes their account (password confirmed)", status == 200 and body.get("deleted") is True, f"status={status} body={body}")
        status, body = c.rpc(token_b, "ping")
        checks.record("deleted account's token no longer works", status == 401, f"status={status}")
        status, body = c.request("POST", "/accounts/v1/login", {"username": user_b, "password": pw_b})
        checks.record("deleted account cannot log in", status == 401, f"status={status}")
        status, body = c.request("POST", "/accounts/v1/delete", {"password": pw_a}, token=token_a2)
        checks.record("A deletes their account (cleanup)", status == 200 and body.get("deleted") is True, f"status={status} body={body}")

    total = len(checks.results)
    print(json.dumps({"passed": checks.passed, "failed": checks.failed, "total": total,
                      "base": args.base, "checks": checks.results}, indent=1))
    if checks.failed:
        print(f"ACCEPTANCE FAILED: {checks.failed}/{total} checks failed", file=sys.stderr)
        return 1
    print(f"ACCEPTANCE PASSED: {checks.passed}/{total} checks passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
