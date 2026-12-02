#!/bin/sh
set -eu

REPO="${LOCALBOARD_REPO:-sairajchouhan/better-jira}"
VERSION="${LOCALBOARD_VERSION:-latest}"
INSTALL_DIR="${LOCALBOARD_INSTALL_DIR:-$HOME/.local/bin}"

say() {
  printf '%s\n' "$*"
}

fail() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}

need_cmd() {
  command -v "$1" >/dev/null 2>&1 || fail "required command '$1' is not installed"
}

need_cmd curl
need_cmd uname
need_cmd tar

OS_RAW=$(uname -s)
ARCH_RAW=$(uname -m)

case "$OS_RAW" in
  Darwin) OS="darwin" ;;
  Linux)  OS="linux" ;;
  *)      fail "unsupported operating system: $OS_RAW (macOS and Linux are supported)" ;;
esac

case "$ARCH_RAW" in
  arm64|aarch64) ARCH="arm64" ;;
  x86_64|amd64)  ARCH="x64" ;;
  *)             fail "unsupported CPU architecture: $ARCH_RAW (arm64 and x64 are supported)" ;;
esac

ASSET="localboard-${OS}-${ARCH}"
ARCHIVE="${ASSET}.tar.gz"
DOWNLOAD_FILE=""
TMP_DIR=$(mktemp -d "${TMPDIR:-/tmp}/localboard-install.XXXXXX")
trap 'rm -rf "$TMP_DIR"' EXIT INT TERM

fetch_silent() {
  url="$1"
  dest="$2"
  curl -fsSL --retry 3 --retry-delay 1 -o "$dest" "$url"
}

fetch_binary() {
  url="$1"
  dest="$2"
  if [ -t 2 ]; then
    curl -fL --progress-bar --retry 3 --retry-delay 1 -o "$dest" "$url"
  else
    curl -fsSL --retry 3 --retry-delay 1 -o "$dest" "$url"
  fi
}

checksum_for() {
  awk -v target="$1" '$2 == target || $2 == ("*" target) { print $1; exit }' "${TMP_DIR}/checksums.txt"
}

# For private repos, pass GITHUB_TOKEN (with repo read access) to download release assets via the GitHub API.
download_release_files() {
  if [ -n "${GITHUB_TOKEN:-}" ]; then
    if [ "$VERSION" = "latest" ]; then
      api_url="https://api.github.com/repos/${REPO}/releases/latest"
    else
      api_url="https://api.github.com/repos/${REPO}/releases/tags/${VERSION}"
    fi
    release_json="${TMP_DIR}/release.json"
    curl -fsSL \
      -H "Authorization: Bearer ${GITHUB_TOKEN}" \
      -H "Accept: application/vnd.github+json" \
      -o "$release_json" "$api_url" || fail "could not read release metadata from ${api_url}"

    checksum_url=$(awk '
      /"url": "https:\/\/api\.github\.com\/repos\/.*\/releases\/assets\// { last_url=$2 }
      $1 == "\"name\":" && $2 ~ /"checksums\.txt"/ { gsub(/[",]/, "", last_url); print last_url; exit }
    ' "$release_json")
    [ -n "$checksum_url" ] || fail "checksums.txt not found in ${REPO} (${VERSION})"

    curl -fsSL -H "Authorization: Bearer ${GITHUB_TOKEN}" -H "Accept: application/octet-stream" \
      -o "${TMP_DIR}/checksums.txt" "$checksum_url" || fail "failed to download checksums.txt"

    if [ -n "$(checksum_for "$ARCHIVE")" ]; then
      DOWNLOAD_FILE="$ARCHIVE"
    elif [ -n "$(checksum_for "$ASSET")" ]; then
      DOWNLOAD_FILE="$ASSET"
    else
      fail "release asset ${ARCHIVE} (or ${ASSET}) not found in checksums.txt"
    fi

    asset_url=$(awk -v name="\"$DOWNLOAD_FILE\"" '
      /"url": "https:\/\/api\.github\.com\/repos\/.*\/releases\/assets\// { last_url=$2 }
      $1 == "\"name\":" && $2 ~ name { gsub(/[",]/, "", last_url); print last_url; exit }
    ' "$release_json")
    [ -n "$asset_url" ] || fail "release asset ${DOWNLOAD_FILE} not found in ${REPO} (${VERSION})"

    say "Downloading ${DOWNLOAD_FILE}..."
    if [ -t 2 ]; then
      curl -fL --progress-bar -H "Authorization: Bearer ${GITHUB_TOKEN}" -H "Accept: application/octet-stream" \
        -o "${TMP_DIR}/${DOWNLOAD_FILE}" "$asset_url" || fail "failed to download ${DOWNLOAD_FILE}"
    else
      curl -fsSL -H "Authorization: Bearer ${GITHUB_TOKEN}" -H "Accept: application/octet-stream" \
        -o "${TMP_DIR}/${DOWNLOAD_FILE}" "$asset_url" || fail "failed to download ${DOWNLOAD_FILE}"
    fi
  else
    if [ "$VERSION" = "latest" ]; then
      base_url="https://github.com/${REPO}/releases/latest/download"
    else
      base_url="https://github.com/${REPO}/releases/download/${VERSION}"
    fi
    fetch_silent "${base_url}/checksums.txt" "${TMP_DIR}/checksums.txt" || fail "failed to download ${base_url}/checksums.txt"
    if [ -n "$(checksum_for "$ARCHIVE")" ]; then
      DOWNLOAD_FILE="$ARCHIVE"
    elif [ -n "$(checksum_for "$ASSET")" ]; then
      DOWNLOAD_FILE="$ASSET"
    else
      fail "release asset ${ARCHIVE} (or ${ASSET}) not found in checksums.txt"
    fi
    say "Downloading ${DOWNLOAD_FILE}..."
    fetch_binary "${base_url}/${DOWNLOAD_FILE}" "${TMP_DIR}/${DOWNLOAD_FILE}" || fail "failed to download ${base_url}/${DOWNLOAD_FILE}"
  fi
}

verify_checksum() {
  say "Verifying SHA-256 checksum..."
  expected=$(checksum_for "$DOWNLOAD_FILE")
  [ -n "$expected" ] || fail "checksum for ${DOWNLOAD_FILE} not found in checksums.txt"
  if command -v shasum >/dev/null 2>&1; then
    actual=$(shasum -a 256 "${TMP_DIR}/${DOWNLOAD_FILE}" | awk '{print $1}')
  elif command -v sha256sum >/dev/null 2>&1; then
    actual=$(sha256sum "${TMP_DIR}/${DOWNLOAD_FILE}" | awk '{print $1}')
  else
    fail "neither shasum nor sha256sum is installed to verify download integrity"
  fi
  [ "$actual" = "$expected" ] || fail "checksum mismatch for ${DOWNLOAD_FILE} (expected ${expected}, got ${actual})"
}

say "Installing localboard (${OS}/${ARCH}) from ${REPO} (${VERSION})..."
download_release_files
verify_checksum

mkdir -p "$INSTALL_DIR"
case "$DOWNLOAD_FILE" in
  *.tar.gz)
    mkdir -p "${TMP_DIR}/extract"
    tar -xzf "${TMP_DIR}/${DOWNLOAD_FILE}" -C "${TMP_DIR}/extract"
    [ -f "${TMP_DIR}/extract/localboard" ] || fail "archive ${DOWNLOAD_FILE} did not contain localboard binary"
    mv "${TMP_DIR}/extract/localboard" "${INSTALL_DIR}/localboard"
    ;;
  *)
    mv "${TMP_DIR}/${DOWNLOAD_FILE}" "${INSTALL_DIR}/localboard"
    ;;
esac
chmod 755 "${INSTALL_DIR}/localboard"

say ""
say "Installed localboard to ${INSTALL_DIR}/localboard"

case ":${PATH}:" in
  *":${INSTALL_DIR}:"*)
    say ""
    say "Run: localboard"
    ;;
  *)
    say ""
    say "Add ${INSTALL_DIR} to your PATH to run 'localboard' from anywhere:"
    say "  export PATH=\"${INSTALL_DIR}:\$PATH\""
    say ""
    say "Then run:"
    say "  localboard"
    ;;
esac
