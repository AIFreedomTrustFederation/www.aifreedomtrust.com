#!/usr/bin/env bash
# Save an authorized Cloudflare API token privately, only if missing.
set +x
set -euo pipefail
umask 077
exec python - "$@" 3<&0 <<'PY'
import argparse, os, pathlib, re, stat, sys, tempfile, termios

parser = argparse.ArgumentParser(description="Initialize a private Termux credential file once.")
parser.add_argument("--replace", action="store_true", help="Explicitly replace an existing credential.")
args = parser.parse_args()

def valid(value):
    return (20 <= len(value) <= 512 and re.fullmatch(r"[A-Za-z0-9_-]+", value)
            and not value.lower().startswith(("github_pat_", "ghp_", "gho_", "ghu_", "ghs_", "ghr_")))

def private_file(path):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as f:
        st = os.fstat(f.fileno())
        if not stat.S_ISREG(st.st_mode) or st.st_uid != os.getuid() or st.st_mode & 0o077 or not 0 < st.st_size <= 4096:
            raise ValueError("Existing file is not owner-private.")
        value = f.read(4097).decode("ascii").strip()
        if not valid(value):
            raise ValueError("Existing credential format is invalid; explicitly request replacement.")
    return True

def main():
    home = pathlib.Path.home().resolve()
    parent = home / ".config" / "aift"
    parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    st = parent.lstat()
    if not stat.S_ISDIR(st.st_mode) or st.st_uid != os.getuid() or parent.resolve() != parent:
        raise ValueError("Credential directory must be a real owner-controlled directory.")
    parent.chmod(0o700)
    dest = parent / "cloudflare-deploy.token"
    if dest.exists() or dest.is_symlink():
        if not args.replace:
            private_file(dest)
            print("PASS: Existing private credential preserved; no token prompt.")
            return
        st = dest.lstat()
        if not stat.S_ISREG(st.st_mode) or st.st_uid != os.getuid():
            raise ValueError("Refusing to replace an unsafe credential path.")
    if not os.isatty(3):
        raise ValueError("An interactive terminal is required.")
    fd = os.dup(3)
    old = None
    try:
        old = termios.tcgetattr(fd)
        attrs = termios.tcgetattr(fd)
        attrs[3] &= ~termios.ECHO
        termios.tcsetattr(fd, termios.TCSAFLUSH, attrs)
        print("Cloudflare API token (hidden): ", end="", file=sys.stderr, flush=True)
        with os.fdopen(os.dup(fd), "r", encoding="utf-8") as tty:
            value = tty.readline(4097).rstrip("\r\n")
    finally:
        try:
            if old is not None:
                termios.tcsetattr(fd, termios.TCSANOW, old)
        finally:
            os.close(fd)
            print(file=sys.stderr, flush=True)
    if not valid(value):
        raise ValueError("Credential format rejected; value not saved.")
    fd, temp = tempfile.mkstemp(prefix=".credential-", dir=parent)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(value.encode("ascii"))
            f.flush()
            os.fsync(f.fileno())
        if args.replace:
            os.replace(temp, dest)
        else:
            os.link(temp, dest)
        print("PASS: Private credential stored. Verify authentication with the read-only audit.")
    finally:
        pathlib.Path(temp).unlink(missing_ok=True)
if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, UnicodeError, termios.error, KeyboardInterrupt, EOFError):
        print("BLOCKED: Credential setup failed; no credential value printed.", file=sys.stderr)
        sys.exit(1)
PY
