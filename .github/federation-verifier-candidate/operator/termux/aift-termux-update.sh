#!/data/data/com.termux/files/usr/bin/bash
# Update the existing Termux and PRoot Ubuntu environments; never reinstall them.
set -uo pipefail

MIN_FREE_KIB=$((1024 * 1024))
FAILURES=0
SKIPPED=0
NO_LOGIN=0
NO_UBUNTU=0
for arg in "$@"; do
  case "$arg" in
    --no-login) NO_LOGIN=1 ;;
    --no-ubuntu) NO_UBUNTU=1 ;;
    --help|-h)
      printf 'Usage: bash %s [--no-login] [--no-ubuntu]\n' "$0"
      exit 0 ;;
    *) printf 'Unknown option: %s\n' "$arg" >&2; exit 2 ;;
  esac
done

if [[ -z ${PREFIX:-} || ! -x "$PREFIX/bin/pkg" ]]; then
  printf 'Run this script directly in Termux, not inside Ubuntu.\n' >&2
  exit 2
fi
if [[ $(id -u) == 0 ]]; then
  printf 'Run as your normal Termux user, not root.\n' >&2
  exit 2
fi

section() { printf '\n=== %s ===\n' "$*"; }
pass() { printf 'PASS: %s\n' "$*"; }
fail() { printf 'FAIL: %s\n' "$*" >&2; FAILURES=$((FAILURES+1)); }
skip() { printf 'SKIP: %s\n' "$*"; SKIPPED=$((SKIPPED+1)); }
free_kib() { df -Pk "$1" | awk 'NR>1 {n=$4} END {if(n ~ /^[0-9]+$/) print n; else exit 1}'; }
space_ok() {
  local available
  available=$(free_kib "$1") || return 1
  [[ $available =~ ^[0-9]+$ ]] && (( available >= MIN_FREE_KIB ))
}

# Keep current configuration files during package upgrades; abort any transaction
# that would remove installed packages. No autoremove, resets or cleanup commands.
export DEBIAN_FRONTEND=noninteractive
APT=(apt-get -y --no-remove -o Dpkg::Options::=--force-confold)

section 'Storage before update'
df -h "$HOME" "$PREFIX"
if ! space_ok "$PREFIX" || ! space_ok "$HOME"; then
  printf 'Less than 1 GiB free, or storage could not be measured. Free space manually and rerun.\n' >&2
  exit 1
fi

section 'Termux package update'
if pkg update -y; then
  if "${APT[@]}" dist-upgrade; then
    pass 'Termux packages upgraded'
    section 'Required engineering tools'
    # Do not replace an existing LTS Node.js package with the regular package.
    NODE_PKG=nodejs
    if dpkg-query -W -f='${Status}' nodejs-lts 2>/dev/null | grep -qx 'install ok installed'; then
      NODE_PKG=nodejs-lts
    fi
    if space_ok "$PREFIX" && "${APT[@]}" install git gh curl wget jq python "$NODE_PKG" openssl openssh proot-distro coreutils findutils; then
      pass 'Engineering tools installed or updated'
      if ! command -v npm >/dev/null 2>&1; then
        if space_ok "$PREFIX" && apt-cache show npm >/dev/null 2>&1 && "${APT[@]}" install npm; then
          pass 'Separate npm package installed'
        else
          fail 'npm missing; inspect the available Node.js packages'
        fi
      fi
    else
      fail 'Tool installation failed or storage is below 1 GiB; inspect the package output'
    fi
  else
    fail 'Termux upgrade failed (package removals are not authorized by this script)'
    skip 'Tool installation; resolve the package upgrade first'
  fi
else
  fail 'Termux package index update failed'
  skip 'Termux upgrade and installation using stale indexes'
fi

section 'GitHub authentication'
if command -v gh >/dev/null 2>&1; then
  if gh auth status --hostname github.com; then
    pass 'GitHub authentication is available'
  elif (( NO_LOGIN )); then
    fail 'GitHub authentication unavailable; login disabled by --no-login'
  elif [[ -t 0 && -t 1 ]]; then
    printf 'Complete GitHub login using the official browser/device flow.\n'
    if gh auth login --hostname github.com && gh auth status --hostname github.com; then
      pass 'GitHub authentication verified'
    else
      fail 'GitHub login not completed'
    fi
  else
    fail 'GitHub authentication unavailable; run gh auth login interactively'
  fi
else
  fail 'GitHub CLI is unavailable'
fi

section 'Existing PRoot Ubuntu environment'
if (( NO_UBUNTU )); then
  skip 'Ubuntu update disabled by --no-ubuntu'
elif ! command -v proot-distro >/dev/null 2>&1; then
  fail 'proot-distro unavailable'
elif ! proot-distro login ubuntu -- /bin/true; then
  fail 'Existing Ubuntu environment could not be opened; no new distro installed'
elif ! space_ok "$PREFIX"; then
  fail 'Insufficient free storage for Ubuntu upgrade'
else
  if proot-distro login ubuntu -- /bin/bash -c '
    set -euo pipefail
    export DEBIAN_FRONTEND=noninteractive
    apt-get update
    apt-get -y --no-remove -o Dpkg::Options::=--force-confold upgrade
    printf "\nUbuntu version:\n"
    cat /etc/os-release
  '; then
    pass 'Existing Ubuntu packages updated'
  else
    fail 'Ubuntu upgrade failed; existing distro was not reset or reinstalled'
  fi
fi

section 'Tool verification'
for tool in git gh python node npm openssl curl jq wget ssh proot-distro; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    fail "$tool not found"
    continue
  fi
  printf '%s: ' "$tool"
  case "$tool" in
    ssh) ssh -V 2>&1 ;;
    openssl) openssl version ;;
    proot-distro) printf '%s\n' "$(command -v proot-distro)" ;;
    *) "$tool" --version ;;
  esac || fail "$tool version check failed"
done

section 'Termux information'
if command -v termux-info >/dev/null 2>&1; then
  termux-info || fail 'termux-info failed'
else
  fail 'termux-info not found'
fi
section 'Storage after update'
df -h "$HOME" "$PREFIX" || fail 'Storage report failed'
section 'Summary'
printf 'Failures: %s | Skipped stages: %s\n' "$FAILURES" "$SKIPPED"
printf 'No repository reset, distro reinstall, model deletion, credential export or Cloudflare deployment was requested by this script.\n'
if (( FAILURES > 0 )); then
  printf 'UPDATE INCOMPLETE: review the failures above and rerun after fixing them.\n' >&2
  exit 1
elif (( SKIPPED > 0 )); then
  printf 'Completed selected/available stages; review the skipped stages above.\n'
else
  printf 'UPDATE COMPLETE: requested update and verification commands succeeded.\n'
fi
