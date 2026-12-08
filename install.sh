#!/bin/sh
# Adapted from pingdotgg/t3code@2306a1f2 scripts/install.sh
# Installs the localboard CLI from a GitHub Release archive. Needs only sh, tar, curl, and shasum or sha256sum; no Bun,
# Node or compiler.
#
#   curl -fsSL https://raw.githubusercontent.com/sairajchouhan/LocalBoard/main/install.sh | sh
#
# Environment:
#   LOCALBOARD_VERSION           version to install, e.g. 0.2.0 (default: latest)
#   LOCALBOARD_INSTALL_DIR       where the `localboard` command goes (default: ~/.local/bin)
#   LOCALBOARD_HOME              app home (default: ~/Library/Application Support/LocalBoard on macOS,
#                                ${XDG_DATA_HOME:-~/.local/share}/localboard on Linux)
#   LOCALBOARD_REPO              GitHub repository (default: sairajchouhan/LocalBoard)
#   LOCALBOARD_RELEASE_BASE_URL  mirror with GitHub's latest/download and download/v<version> paths
#   GITHUB_TOKEN                 read release assets of a private repository through the GitHub API
#
# The archive is unpacked into <app home>/runtime/versions/<version>, and the command is a two-line launcher script
# that is swapped atomically, so `localboard update` and a background service reuse the same layout.
set -eu

repo="${LOCALBOARD_REPO:-sairajchouhan/LocalBoard}"
base_url="${LOCALBOARD_RELEASE_BASE_URL:-https://github.com/${repo}/releases}"
base_url="${base_url%/}"
requested="${LOCALBOARD_VERSION:-latest}"
requested="${requested#v}"
bin_dir="${LOCALBOARD_INSTALL_DIR:-$HOME/.local/bin}"

fail() {
  printf '\nlocalboard install: %s\n' "$1" >&2
  exit 1
}
say() {
  printf '  %s\n' "$1" >&2
}

case "$(uname -s)" in
  Darwin) platform="darwin"; default_home="$HOME/Library/Application Support/LocalBoard" ;;
  Linux) platform="linux"; default_home="${XDG_DATA_HOME:-$HOME/.local/share}/localboard" ;;
  *) fail "unsupported operating system $(uname -s) (macOS and Linux are supported)" ;;
esac
case "$(uname -m)" in
  arm64 | aarch64) arch="arm64" ;;
  x86_64 | amd64) arch="x64" ;;
  *) fail "unsupported CPU architecture $(uname -m)" ;;
esac
app_home="${LOCALBOARD_HOME:-$default_home}"
case "$app_home" in /*) ;; *) app_home="$(pwd -P)/$app_home" ;; esac
# Trailing slashes would put `//` in the paths the ownership check compares.
while [ "${app_home%/}" != "$app_home" ] && [ "$app_home" != / ]; do app_home="${app_home%/}"; done
while [ "${bin_dir%/}" != "$bin_dir" ] && [ "$bin_dir" != / ]; do bin_dir="${bin_dir%/}"; done
case "$bin_dir" in /*) ;; *) bin_dir="$(pwd -P)/$bin_dir" ;; esac

command -v curl >/dev/null 2>&1 || fail "curl is required"
command -v tar >/dev/null 2>&1 || fail "tar is required"
if command -v sha256sum >/dev/null 2>&1; then
  checksum() { sha256sum < "$1" | cut -d' ' -f1; }
elif command -v shasum >/dev/null 2>&1; then
  checksum() { shasum -a 256 < "$1" | cut -d' ' -f1; }
else
  fail "sha256sum or shasum is required"
fi

asset="localboard-${platform}-${arch}.tar.gz"
versions_dir="${app_home}/runtime/versions"
if [ "$requested" = latest ]; then
  download_base="${base_url}/latest/download"
  api_release="https://api.github.com/repos/${repo}/releases/latest"
else
  download_base="${base_url}/download/v${requested}"
  api_release="https://api.github.com/repos/${repo}/releases/tags/v${requested}"
fi

# fetch <file> <dest>: exit 44 when the release has no such file.
if [ -n "${GITHUB_TOKEN:-}" ]; then
  release_json=""
  fetch() {
    if [ -z "$release_json" ]; then
      release_json="$(mktemp)"
      curl -fsSL -H "Authorization: Bearer ${GITHUB_TOKEN}" -H "Accept: application/vnd.github+json" \
        -o "$release_json" "$api_release" || fail "could not read release metadata from ${api_release}"
    fi
    url="$(awk -v name="\"$1\"" '
      /"url": "https:\/\/api\.github\.com\/repos\/.*\/releases\/assets\// { last=$2 }
      $1 == "\"name\":" && $2 ~ name { gsub(/[",]/, "", last); print last; exit }
    ' "$release_json")"
    [ -n "$url" ] || return 44
    curl -fsSL -H "Authorization: Bearer ${GITHUB_TOKEN}" -H "Accept: application/octet-stream" -o "$2" "$url"
  }
else
  fetch() {
    status="$(curl -sSL --retry 3 --retry-delay 1 -w '%{http_code}' -o "$2" "${download_base}/$1")" || return 1
    case "$status" in
      2??) return 0 ;;
      404) return 44 ;;
      *) printf 'GET %s returned HTTP %s\n' "${download_base}/$1" "$status" >&2; return 1 ;;
    esac
  }
fi

mkdir -p "$versions_dir"
staging="$(mktemp -d "${versions_dir}/.staging-XXXXXX")"
trap 'rm -rf "$staging"; [ -z "${release_json:-}" ] || rm -f "$release_json"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

say "Installing localboard ${requested} (${platform}/${arch})..."
sums=""
for name in SHA256SUMS checksums.txt; do
  result=0; fetch "$name" "${staging}/${name}" || result=$?
  if [ "$result" -eq 0 ]; then sums="${staging}/${name}"; break; fi
  rm -f "${staging}/${name}"
  [ "$result" -eq 44 ] || fail "could not download the release checksums"
done
[ -n "$sums" ] || fail "the release has no SHA256SUMS"
expected="$(awk -v target="$asset" '$2 == target || $2 == ("*" target) { print $1; exit }' "$sums")"
[ -n "$expected" ] || fail "the release has no archive for ${platform}-${arch}"
fetch "$asset" "${staging}/${asset}" || fail "could not download ${asset}"

say "Verifying the download..."
actual="$(checksum "${staging}/${asset}")"
[ "$actual" = "$expected" ] || fail "checksum mismatch for ${asset}"
tar -xzf "${staging}/${asset}" -C "$staging" || fail "could not unpack ${asset}"
rm -f "${staging}/${asset}" "$sums"
[ -f "${staging}/localboard" ] || fail "${asset} has no localboard executable"
chmod 755 "${staging}/localboard"
version_line="$("${staging}/localboard" --version)" || fail "the downloaded executable does not run"
version="${version_line#localboard v}"
case "$version" in "" | */* | .* | *" "*) fail "the downloaded executable reports an unexpected version: ${version_line}" ;; esac
[ "$requested" = latest ] || [ "$version" = "$requested" ] || fail "the v${requested} release contains localboard v${version}"
target_dir="${versions_dir}/${version}"

if [ -f "${target_dir}/.install-complete" ] && [ "$(cat "${target_dir}/.install-complete")" = "$version" ]; then
  say "Version ${version} is already downloaded."
else
  printf '%s\n' "$version" > "${staging}/.install-complete"
  rm -rf "$target_dir"
  mv "$staging" "$target_dir"
  # When a concurrent install published first, mv moved this copy inside it; keep only theirs.
  rm -rf "${target_dir}/${staging##*/}"
fi

mkdir -p "$bin_dir"
# The launcher execs the version by absolute path. `localboard update` writes the same script.
nl='
'
launcher_head="#!/bin/sh${nl}exec '"
launcher_tail="' \"\$@\"${nl}"
launcher_script() {
  quoted="$(printf '%sx' "$1" | sed "s/'/'\\\\''/g")"
  printf '%s%s%s' "$launcher_head" "${quoted%x}" "$launcher_tail"
}
# The executable an unedited launcher script at $1 runs; a user's own wrapper prints nothing.
script_target() {
  [ -f "$1" ] && [ ! -L "$1" ] && [ "$(wc -c < "$1")" -le 4096 ] || return 0
  contents="$(cat "$1"; printf x)"
  contents="${contents%x}"
  case "$contents" in "$launcher_head"*"$launcher_tail") ;; *) return 0 ;; esac
  quoted="${contents#"$launcher_head"}"
  unquoted="$(printf '%sx' "${quoted%"$launcher_tail"}" | sed "s/'\\\\''/'/g")"
  unquoted="${unquoted%x}"
  [ -n "$unquoted" ] && [ "$(launcher_script "$unquoted"; printf x)" = "${contents}x" ] && printf '%s' "$unquoted"
  return 0
}
# Exactly <versions>/<version>/localboard ($1 under $2), never another program inside a version.
version_executable() {
  case "$1" in "$2"/*) ;; *) return 1 ;; esac
  case "${1#"$2"/}" in */*/*) return 1 ;; */localboard) return 0 ;; *) return 1 ;; esac
}
# Replace only this home's own commands: a launcher into its versions, the desktop app's launcher link, or a plain
# binary from the previous installer. Anything else (a user's script, another tool) belongs to someone else.
slot_empty=true
if [ -e "${bin_dir}/localboard" ] || [ -L "${bin_dir}/localboard" ]; then
  slot_empty=false
  owned=false
  real_versions_dir="$(CDPATH='' cd -P -- "$versions_dir" && pwd)"
  if [ -L "${bin_dir}/localboard" ]; then
    existing="$(readlink "${bin_dir}/localboard" 2>/dev/null || true)"
    case "$existing" in /*) ;; *) existing="${bin_dir}/${existing}" ;; esac
  else
    existing="$(script_target "${bin_dir}/localboard")"
  fi
  if [ -n "$existing" ]; then
    case "$existing" in
      */./* | */../* | */. | */..) ;;
      *)
        if version_executable "$existing" "$versions_dir" || version_executable "$existing" "$real_versions_dir" ||
          [ "$existing" = "${app_home}/bin/localboard" ]; then owned=true; fi
        ;;
    esac
    existing_dir="$(CDPATH='' cd -P -- "$(dirname -- "$existing")" 2>/dev/null && pwd || true)"
    if [ -n "$existing_dir" ] && version_executable "${existing_dir}/${existing##*/}" "$real_versions_dir"; then owned=true; fi
  elif [ -f "${bin_dir}/localboard" ] && [ ! -L "${bin_dir}/localboard" ] &&
    [ "$(wc -c < "${bin_dir}/localboard")" -gt 1048576 ] && LC_ALL=C grep -qF 'Linear-speed UI for Jira Cloud' "${bin_dir}/localboard" 2>/dev/null; then
    # The previous installer copied the binary itself here.
    owned=true
  fi
  "$owned" || fail "another localboard is already at ${bin_dir}/localboard. Remove it and run this again, or run ${target_dir}/localboard directly."
fi
launcher_tmp="$(mktemp "${bin_dir}/.localboard.XXXXXX")"
trap 'rm -f "$launcher_tmp"; rm -rf "$staging"; [ -z "${release_json:-}" ] || rm -f "$release_json"' EXIT
launcher_script "${target_dir}/localboard" > "$launcher_tmp"
chmod 755 "$launcher_tmp"
# An empty slot is hard-linked without -f, so a file that appears after the check above is kept; an owned one is
# replaced by rename, so the command never goes missing.
if "$slot_empty"; then
  ln "$launcher_tmp" "${bin_dir}/localboard" || fail "could not write ${bin_dir}/localboard; something else was created there."
else
  mv -f "$launcher_tmp" "${bin_dir}/localboard"
fi
rm -f "$launcher_tmp"
rm -rf "$staging"
[ -z "${release_json:-}" ] || rm -f "$release_json"
trap - EXIT
# `localboard update` repoints and `localboard uninstall` removes the launchers recorded here.
launcher="$(CDPATH='' cd -P -- "$bin_dir" && pwd)/localboard"
launchers="${app_home}/runtime/launchers"
grep -qxF "$launcher" "$launchers" 2>/dev/null || printf '%s\n' "$launcher" >> "$launchers"

say "Installed localboard ${version} to ${bin_dir}/localboard"
first="$(command -v localboard 2>/dev/null | tr -s / || true)"
case "$first" in "" | "${bin_dir}/localboard") first= ;; esac
if [ -n "$first" ]; then
  say "Another localboard at ${first} runs first; run ${bin_dir}/localboard to use this one."
else
  case ":${PATH}:" in
    *":${bin_dir}:"* | *":${bin_dir}/:"*) say "Run: localboard" ;;
    *)
      say "Add ${bin_dir} to your PATH to run 'localboard' from anywhere:"
      say "  export PATH=\"\$PATH:${bin_dir}\""
      ;;
  esac
fi
