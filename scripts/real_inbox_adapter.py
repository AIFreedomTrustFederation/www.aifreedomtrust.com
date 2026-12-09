#!/usr/bin/env python3
"""Expose a real mailbox over loopback HTTP for the production inbox acceptance.

Two modes:

* ``imap`` (production): connect to a dedicated IMAP mailbox with TLS, record a
  baseline UID, fetch only new messages, parse the plain-text bodies, and serve
  them to the acceptance runner on 127.0.0.1 behind a bearer token. Message
  bodies, links, tokens, and mailbox credentials are never logged. The mailbox
  must be a dedicated, verified acceptance destination; the adapter only serves
  addresses supplied on the command line.
* ``ingest`` (test seam only): accept the gateway webhook on ``/capture`` and
  serve the same ``/messages`` API. This is not production delivery and is
  refused by the production orchestrator unless it is explicitly allowed on a
  loopback base URL with ``--allow-local``.

The adapter deliberately does not parse HTML into clickable content, does not
store bodies on disk, and does not write addresses, tokens, or bodies to its
log. It is a reader, not a mailbox provider.
"""
from __future__ import annotations

import argparse
import email
import hashlib
import hmac
import html
import imaplib
import json
import os
import re
import secrets
import signal
import ssl
import sys
import threading
import time
import traceback
from email import policy
from email.parser import BytesParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

TOKEN_MIN = 32
DEFAULT_POLL_SECONDS = 2.0
DEFAULT_MAX_MESSAGES = 500


def sha256_text(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def address_digest(value: str) -> str:
    return sha256_text(value.strip().lower())[:16]


def normalize_address(value: str) -> str:
    return value.strip().lower()


def valid_address(value: str) -> bool:
    address = normalize_address(value)
    if not address or len(address) > 254 or any(ch.isspace() for ch in address):
        return False
    local, sep, domain = address.partition("@")
    labels = domain.split(".")
    return bool(sep and local and "@" not in domain and len(labels) >= 2 and all(labels))


def strip_html(value: str) -> str:
    value = re.sub(r"(?is)<(script|style)\b.*?</\1>", " ", value)
    value = re.sub(r"(?s)<[^>]+>", " ", value)
    value = value.replace("\r\n", "\n").replace("\r", "\n")
    return html.unescape(value).strip()


def message_text(msg: email.message.Message) -> str:
    """Return the most faithful plain-text representation of a message."""
    if msg.is_multipart():
        plain: str | None = None
        parts: list[str] = []
        for part in msg.walk():
            ctype = part.get_content_type()
            if ctype == "text/plain" and plain is None:
                try:
                    plain = part.get_content()
                except Exception:  # noqa: BLE001 - malformed part
                    plain = None
            elif ctype == "text/html":
                try:
                    parts.append(part.get_content())
                except Exception:  # noqa: BLE001
                    pass
        if plain and plain.strip():
            return plain.strip()
        if parts:
            return strip_html("\n".join(parts))
        return ""
    ctype = msg.get_content_type()
    if ctype == "text/html":
        try:
            return strip_html(msg.get_content())
        except Exception:  # noqa: BLE001
            return ""
    try:
        return (msg.get_content() or "").strip()
    except Exception:  # noqa: BLE001
        return ""


def message_recipients(msg: email.message.Message) -> list[str]:
    values: list[str] = []
    for header in ("Delivered-To", "X-Original-To", "To", "Cc"):
        raw = msg.get(header)
        if not raw:
            continue
        # Addresses may be comma-separated; the acceptance addresses are simple.
        for part in raw.split(","):
            value = part.strip().strip('"')
            if value and value not in values:
                values.append(value)
    return values


def message_header(msg: email.message.Message, name: str, default: str = "") -> str:
    value = msg.get(name)
    if value is None:
        return default
    return str(value).strip()


class MessageStore:
    """In-memory, token-bearing message store with dedupe by IMAP UID."""

    def __init__(self, addresses: list[str], mode: str, mailbox_label: str) -> None:
        self.addresses = {normalize_address(a) for a in addresses}
        self.mode = mode
        self.mailbox_label = mailbox_label
        self.mailbox_digest = sha256_text(mailbox_label)[:32]
        self._lock = threading.Lock()
        self._messages: list[dict[str, Any]] = []
        self._uids: set[int] = set()
        self.max_uid = 0
        self.uid_validity: int | None = None
        self.last_poll_at: float | None = None

    def add(self, uid: int, uid_validity: int | None, to: str, subject: str, text: str, received_at: str) -> bool:
        normalized = normalize_address(to)
        if normalized not in self.addresses:
            return False
        with self._lock:
            if uid in self._uids:
                return False
            if len(self._messages) >= DEFAULT_MAX_MESSAGES:
                return False
            self._messages.append({
                "uid": uid,
                "uidValidity": uid_validity,
                "to": normalized,
                "subject": subject,
                "text": text,
                "receivedAt": received_at,
                "mode": self.mode,
                "mailbox": self.mailbox_digest,
            })
            self._uids.add(uid)
            self.max_uid = max(self.max_uid, uid)
            return True

    def snapshot(self) -> list[dict[str, Any]]:
        with self._lock:
            return [dict(message) for message in self._messages]

    def count_to(self, address: str) -> int:
        target = normalize_address(address)
        with self._lock:
            return sum(1 for message in self._messages if message["to"] == target)

    def purge(self, addresses: list[str]) -> tuple[int, list[str]]:
        targets = {normalize_address(a) for a in addresses}
        with self._lock:
            kept = [message for message in self._messages if message["to"] not in targets]
            purged = len(self._messages) - len(kept)
            self._messages = kept
            self._uids = {message["uid"] for message in kept}
            return purged, []

    def contains(self, uid: int) -> bool:
        with self._lock:
            return uid in self._uids


def require_uidplus(client: imaplib.IMAP4) -> None:
    status, data = client.capability()
    if status != "OK" or not data or not all(isinstance(part, bytes) for part in data):
        raise RuntimeError("IMAP capabilities unavailable")
    if b"UIDPLUS" not in b" ".join(data).upper().split():
        raise RuntimeError("IMAP UIDPLUS required for scoped cleanup")


def selected_uidvalidity(client: imaplib.IMAP4) -> int:
    kind, values = client.response("UIDVALIDITY")
    if kind != "UIDVALIDITY" or not values or not isinstance(values[0], bytes) or not values[0].isdigit() or not 0 < int(values[0]) <= 4294967295:
        raise RuntimeError("IMAP mailbox UIDVALIDITY missing or invalid")
    return int(values[0])


class ImapSource:
    def __init__(self, store: MessageStore, cfg: argparse.Namespace) -> None:
        self.store = store
        self.cfg = cfg
        self.imap: imaplib.IMAP4 | None = None
        self._poll_lock = threading.Lock()
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def connect(self) -> None:
        if self.cfg.imap_ssl:
            context = ssl.create_default_context()
            if self.cfg.imap_insecure:
                context.check_hostname = False
                context.verify_mode = ssl.CERT_NONE
            self.imap = imaplib.IMAP4_SSL(self.cfg.imap_host, self.cfg.imap_port, ssl_context=context)
        else:
            self.imap = imaplib.IMAP4(self.cfg.imap_host, self.cfg.imap_port)
        self.imap.login(self.cfg.imap_user, self.cfg.imap_password)
        require_uidplus(self.imap)
        status, _ = self.imap.select(self.cfg.imap_mailbox, readonly=False)
        if status != "OK":
            raise RuntimeError("IMAP mailbox selection failed")
        self.store.uid_validity = selected_uidvalidity(self.imap)
        status, data = self.imap.uid("search", None, "ALL")
        if status != "OK":
            raise RuntimeError(f"IMAP search failed: {status!r}")
        uids = [int(part) for part in (data[0] or b"").split() if part]
        self.store.max_uid = max(uids, default=0)

    def require_same_epoch(self) -> None:
        if self.imap is None or self.store.uid_validity is None:
            raise RuntimeError("IMAP mailbox identity unavailable")
        status, data = self.imap.status(self.cfg.imap_mailbox, "(UIDVALIDITY)")
        if status != "OK" or not data or not isinstance(data[0], bytes):
            raise RuntimeError("IMAP mailbox identity unavailable")
        match = re.search(rb"\(UIDVALIDITY ([0-9]{1,10})\)$", data[0])
        if not match or int(match.group(1)) != self.store.uid_validity:
            raise RuntimeError("IMAP mailbox identity changed")

    def poll_once(self) -> int:
        with self._poll_lock:
            if self.imap is None:
                return 0
            self.require_same_epoch()
            status, data = self.imap.uid("search", None, "ALL")
            if status != "OK":
                raise RuntimeError(f"IMAP search failed: {status!r}")
            uids = [int(part) for part in (data[0] or b"").split() if part]
            new_uids = [uid for uid in uids if uid > self.store.max_uid]
            fetched = 0
            for uid in new_uids:
                status, data = self.imap.uid("fetch", str(uid), "(BODY.PEEK[])")
                if status != "OK" or not data:
                    continue
                raw = data[0]
                if isinstance(raw, tuple):
                    raw = raw[1]
                if not isinstance(raw, (bytes, bytearray)):
                    continue
                msg = BytesParser(policy=policy.default).parsebytes(bytes(raw))
                recipients = message_recipients(msg)
                # The gateway addresses the mailbox with the test address; accept
                # the first matching recipient, or the first recipient if the
                # provider rewrote the envelope in a way that still matches.
                to = next((address for address in recipients if normalize_address(address) in self.store.addresses), recipients[0] if recipients else "")
                if not to:
                    continue
                text = message_text(msg)
                if not text:
                    continue
                received = message_header(msg, "Date") or time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
                if self.store.add(uid, self.store.uid_validity, to, message_header(msg, "Subject"), text, received):
                    fetched += 1
                    self.store.max_uid = max(self.store.max_uid, uid)
            self.store.last_poll_at = time.time()
            return fetched

    def start(self) -> None:
        if self.imap is None:
            self.connect()
        self._thread = threading.Thread(target=self._loop, name="inbox-imap-poll", daemon=True)
        self._thread.start()

    def _loop(self) -> None:
        while not self._stop.is_set():
            try:
                self.poll_once()
            except Exception as exc:  # noqa: BLE001 - reconnect/keep serving
                print(f"inbox-imap-poll error: {type(exc).__name__}", flush=True)
            self._stop.wait(self.cfg.poll_seconds)

    def stop(self) -> None:
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=5)
        if self.imap is not None:
            try:
                self.imap.logout()
            except Exception:  # noqa: BLE001
                pass
            self.imap = None

    def purge(self, addresses: list[str]) -> tuple[int, list[str]]:
        targets = {normalize_address(a) for a in addresses}
        with self._poll_lock:
            if self.imap is None:
                return 0, ["IMAP connection is not available"]
            messages = [message for message in self.store.snapshot() if message["to"] in targets]
            if not messages:
                return 0, []
            try:
                require_uidplus(self.imap)
                self.require_same_epoch()
                if any(message["uidValidity"] != self.store.uid_validity
                       or type(message["uid"]) is not int or not 0 < message["uid"] <= 4294967295
                       for message in messages):
                    raise RuntimeError("invalid captured mailbox identity")
                uid_set = ",".join(str(uid) for uid in sorted({message["uid"] for message in messages}))
                status, _ = self.imap.uid("store", uid_set, "+FLAGS.SILENT", "(\\Deleted)")
                if status != "OK":
                    raise RuntimeError("scoped IMAP STORE failed")
                self.require_same_epoch()
                status, _ = self.imap.uid("expunge", uid_set)
                if status != "OK":
                    raise RuntimeError("scoped IMAP EXPUNGE failed")
                self.require_same_epoch()
                status, remaining = self.imap.uid("search", None, "UID", uid_set)
                if status != "OK" or remaining != [b""]:
                    raise RuntimeError("scoped IMAP cleanup not verified")
            except Exception as exc:  # noqa: BLE001
                return 0, [f"scoped cleanup failed: {type(exc).__name__}"]
            purged, _ = self.store.purge([message["to"] for message in messages])
            return purged, []


class IngestSource:
    """Test seam: the gateway webhook POSTs JSON to /capture."""

    def __init__(self, store: MessageStore) -> None:
        self.store = store

    def capture(self, payload: dict[str, Any]) -> bool:
        to = payload.get("to")
        text = payload.get("text")
        if not isinstance(to, str) or not isinstance(text, str):
            return False
        if not valid_address(to) or len(text) > 262144:
            return False
        uid = int(payload.get("uid") or secrets.randbelow(2**31))
        if self.store.contains(uid):
            return False
        received = str(payload.get("receivedAt") or time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()))
        return self.store.add(uid, None, to, str(payload.get("subject") or ""), text, received)

    def purge(self, addresses: list[str]) -> tuple[int, list[str]]:
        return self.store.purge(addresses)

class Handler(BaseHTTPRequestHandler):
    server_version = "aift-real-inbox/1.0"
    sys_version = ""

    def log_message(self, fmt: str, *args: Any) -> None:
        # Deliberately silent: request lines can contain tokens in paths/query.
        return

    def _authorized(self, token: str) -> bool:
        supplied = self.headers.get("authorization", "")
        return hmac.compare_digest(supplied.encode("utf-8"), f"Bearer {token}".encode("utf-8"))

    def _json(self, status: int, payload: Any) -> None:
        body = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
        self.send_response(status)
        self.send_header("content-type", "application/json; charset=utf-8")
        self.send_header("cache-control", "no-store")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:  # noqa: N802 - http.server API
        token: str = self.server.token  # type: ignore[attr-defined]
        if not self._authorized(token):
            self._json(401, {"error": "unauthorized"})
            return
        if self.path == "/health":
            store: MessageStore = self.server.store  # type: ignore[attr-defined]
            self._json(200, {
                "status": "ok",
                "mode": store.mode,
                "mailbox": store.mailbox_digest,
                "addressDigests": sorted({address_digest(a) for a in store.addresses}),
                "addressCount": len(store.addresses),
                "messageCount": len(store.snapshot()),
                "maxUid": store.max_uid,
                "uidValidity": store.uid_validity,
                "lastPollAt": store.last_poll_at,
            })
            return
        if self.path == "/messages":
            store = self.server.store  # type: ignore[attr-defined]
            self._json(200, store.snapshot())
            return
        self._json(404, {"error": "not_found"})

    def do_POST(self) -> None:  # noqa: N802 - http.server API
        token: str = self.server.token  # type: ignore[attr-defined]
        if self.path == "/capture":
            # Test seam only. Never exposed by the production IMAP adapter.
            if self.server.store.mode != "ingest":  # type: ignore[attr-defined]
                self._json(404, {"error": "not_found"})
                return
            length = int(self.headers.get("content-length") or 0)
            if length <= 0 or length > 300000:
                self._json(413, {"error": "too_large"})
                return
            try:
                payload = json.loads(self.rfile.read(length).decode("utf-8"))
            except Exception:  # noqa: BLE001
                self._json(400, {"error": "bad_json"})
                return
            if not isinstance(payload, dict) or not self.server.source.capture(payload):  # type: ignore[attr-defined]
                self._json(422, {"error": "rejected"})
                return
            self._json(202, {"accepted": True})
            return
        if self.path == "/purge":
            if not self._authorized(token):
                self._json(401, {"error": "unauthorized"})
                return
            source = self.server.source  # type: ignore[attr-defined]
            purged, errors = source.purge(list(self.server.store.addresses))  # type: ignore[attr-defined]
            self._json(200, {"purged": purged, "remaining": len(self.server.store.snapshot()), "errors": errors})
            return
        self._json(404, {"error": "not_found"})


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mode", choices=("imap", "ingest"), required=True)
    parser.add_argument("--address", action="append", default=[], required=True,
                        help="dedicated verified acceptance address (repeatable)")
    parser.add_argument("--token", required=True, help=f"bearer token, at least {TOKEN_MIN} characters")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument("--poll-seconds", type=float, default=DEFAULT_POLL_SECONDS)
    parser.add_argument("--imap-host", default="")
    parser.add_argument("--imap-port", type=int, default=993)
    parser.add_argument("--imap-user", default="")
    parser.add_argument("--imap-password-env", default="")
    parser.add_argument("--imap-mailbox", default="INBOX")
    parser.add_argument("--imap-ssl", action="store_true", default=True)
    parser.add_argument("--no-imap-ssl", action="store_true", help="use plaintext IMAP (local mock only)")
    parser.add_argument("--imap-insecure", action="store_true", help="local mock/self-signed only")
    parser.add_argument("--allow-local", action="store_true", help="allow non-production/test configuration")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    args.imap_ssl = not args.no_imap_ssl
    if args.mode == "imap":
        args.imap_password = os.environ.get(args.imap_password_env, "")
    addresses = [normalize_address(a) for a in args.address]
    if len(addresses) < 2:
        print("ERROR: at least two dedicated acceptance addresses are required", file=sys.stderr)
        return 2
    if any(not valid_address(a) for a in addresses):
        print("ERROR: invalid acceptance address", file=sys.stderr)
        return 2
    if len(args.token) < TOKEN_MIN:
        print(f"ERROR: token must be at least {TOKEN_MIN} characters", file=sys.stderr)
        return 2
    if args.mode == "imap":
        missing = [name for name, value in (
            ("--imap-host", args.imap_host),
            ("--imap-user", args.imap_user),
            ("--imap-password-env", args.imap_password_env),
        ) if not value]
        if missing:
            print(f"ERROR: missing {', '.join(missing)} for IMAP mode", file=sys.stderr)
            return 2
        if args.imap_insecure and not args.allow_local:
            print("ERROR: --imap-insecure is allowed only with --allow-local", file=sys.stderr)
            return 2
        if not args.imap_password_env or not os.environ.get(args.imap_password_env):
            print(f"ERROR: environment {args.imap_password_env} is not set", file=sys.stderr)
            return 2
    else:
        if not args.allow_local:
            print("ERROR: ingest mode is a test seam; production requires --mode imap", file=sys.stderr)
            return 2

    store = MessageStore(addresses, args.mode, f"{args.mode}:{args.imap_host or 'local'}:{args.imap_mailbox}")
    source: ImapSource | IngestSource
    if args.mode == "imap":
        source = ImapSource(store, args)
        try:
            source.connect()
        except Exception as exc:  # noqa: BLE001 - fail closed with a non-secret reason
            print(f"ERROR: IMAP connection failed: {type(exc).__name__}", file=sys.stderr)
            if os.environ.get("FIAM_ADAPTER_DEBUG") == "1":
                traceback.print_exc()
            return 2
        source.start()
    else:
        source = IngestSource(store)

    class Server(ThreadingHTTPServer):
        daemon_threads = True
        allow_reuse_address = True

    server = Server((args.host, args.port), Handler)
    server.token = args.token  # type: ignore[attr-defined]
    server.store = store  # type: ignore[attr-defined]
    server.source = source  # type: ignore[attr-defined]
    url = f"http://{args.host}:{server.server_address[1]}"
    print(f"READY {url}", flush=True)
    stop = threading.Event()

    def handle_signal(_signum: int, _frame: object) -> None:
        stop.set()

    signal.signal(signal.SIGTERM, handle_signal)
    signal.signal(signal.SIGINT, handle_signal)
    thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.5}, daemon=True)
    thread.start()
    try:
        while not stop.is_set():
            stop.wait(0.5)
    finally:
        server.shutdown()
        server.server_close()
        if isinstance(source, ImapSource):
            source.stop()
        print(f"STOP messages={len(store.snapshot())} maxUid={store.max_uid}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
