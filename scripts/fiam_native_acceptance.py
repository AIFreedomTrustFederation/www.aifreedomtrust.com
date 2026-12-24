#!/usr/bin/env python3
"""Run FIAM inbox acceptance on a Federation node, with no external mailbox.

The hosted workflow needs a mailbox password stored as a GitHub secret. This
entry point runs the same checks on a node that can reach the Federation's own
mail server. The mailbox password is generated on the mail host and is read from
a private file there, so it is never a GitHub secret or a command-line value.

It adds restrictions only; every existing check still applies:
  * the mailbox server must be the Federation's (localhost or
    mail.aifreedomtrust.com and names under it) - no outside provider;
  * every acceptance address must be on mail.aifreedomtrust.com;
  * FIAM_INBOX_COMMISSIONED must already be "verified"; it is never set here;
  * TLS certificate and hostname verification stay on.
"""
import argparse
import os
import stat
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import fiam_inbox_ci as bridge

MAIL_DOMAIN = "mail.aifreedomtrust.com"


def native_host(value):
    host = value.strip().lower()
    if host != "localhost" and host != MAIL_DOMAIN and not host.endswith("." + MAIL_DOMAIN):
        raise ValueError("mailbox server is not a Federation mail host")
    return host


def private_text(path):
    """Read a small owner-only regular file without following a final symlink."""
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "r", encoding="utf-8") as handle:
        info = os.fstat(handle.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_mode & 0o077 or info.st_uid != os.geteuid():
            raise ValueError("private file must be a regular file, owned by this user, mode 0600")
        value = handle.read(65537).strip()
    if not value or len(value) > 65536:
        raise ValueError("private file is empty or too large")
    return value


def native_environment(host, port, user, password_file, addresses_file):
    addresses = [a.strip().lower() for a in private_text(addresses_file).replace("\n", ",").split(",") if a.strip()]
    if any(a.rpartition("@")[2] != MAIL_DOMAIN for a in addresses):
        raise ValueError("acceptance addresses must be Federation addresses")
    return {
        "FIAM_INBOX_IMAP_HOST": native_host(host),
        "FIAM_INBOX_IMAP_PORT": str(port),
        "FIAM_INBOX_IMAP_USER": user,
        "FIAM_INBOX_IMAP_PASSWORD": private_text(password_file),
        "FIAM_ACCEPTANCE_ADDRESSES": ",".join(addresses),
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("action", choices=("preflight", "run"))
    parser.add_argument("--imap-host", default=MAIL_DOMAIN)
    parser.add_argument("--imap-port", type=int, default=993)
    parser.add_argument("--imap-user", required=True)
    parser.add_argument("--password-file", required=True)
    parser.add_argument("--addresses-file", required=True)
    args, passthrough = parser.parse_known_args(argv)
    try:
        native = native_environment(args.imap_host, args.imap_port, args.imap_user, args.password_file, args.addresses_file)
    except (OSError, ValueError) as exc:
        # The type only: a message could contain a private path or address.
        print(f"FIAM native acceptance blocked: {type(exc).__name__}", file=sys.stderr)
        return 1
    saved_env, saved_argv = dict(os.environ), sys.argv
    try:
        os.environ.update(native)
        sys.argv = ["fiam_inbox_ci.py", args.action, *passthrough]
        return bridge.main()
    finally:
        sys.argv = saved_argv
        os.environ.clear()
        os.environ.update(saved_env)


if __name__ == "__main__":
    raise SystemExit(main())
