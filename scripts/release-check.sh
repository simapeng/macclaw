#!/bin/bash
# Verify signed/notarized release artifacts for MacClaw.
# Usage:
#   scripts/release-check.sh
#   scripts/release-check.sh --app dist-pack/mac-arm64/MacClaw.app
#   scripts/release-check.sh --app ... --dmg dist-pack/MacClaw-signed.dmg
#   scripts/release-check.sh --skip-dmg

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
DIST_DIR="${SIMPLECLAW_OUTPUT_DIR:-$ROOT_DIR/dist-pack}"

APP_PATH=""
DMG_PATH=""
SKIP_DMG=0

usage() {
  cat <<'EOF'
Usage: scripts/release-check.sh [options]

Options:
  --app <path>      App bundle path (.app). Default: first .app under dist-pack/mac-arm64
  --dmg <path>      DMG path. Default: dist-pack/<AppName>-signed.dmg (fallback: first .dmg in dist-pack)
  --skip-dmg        Skip DMG checks (only verify .app)
  -h, --help        Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --app)
      APP_PATH="${2:-}"
      shift 2
      ;;
    --dmg)
      DMG_PATH="${2:-}"
      shift 2
      ;;
    --skip-dmg)
      SKIP_DMG=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

require_cmd() {
  local cmd="$1"
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "Missing required command: $cmd" >&2
    exit 1
  fi
}

run_step() {
  local label="$1"
  shift
  echo "==> $label"
  "$@"
  echo "OK: $label"
  echo
}

resolve_default_app() {
  local path=""
  if [[ -d "$DIST_DIR/mac-arm64" ]]; then
    path="$(find "$DIST_DIR/mac-arm64" -maxdepth 1 -type d -name "*.app" | sort | head -n 1 || true)"
  fi
  if [[ -z "$path" ]]; then
    path="$(find "$DIST_DIR" -maxdepth 2 -type d -name "*.app" | sort | head -n 1 || true)"
  fi
  echo "$path"
}

resolve_default_dmg() {
  local app_basename="$1"
  local preferred="$DIST_DIR/${app_basename}-signed.dmg"
  if [[ -f "$preferred" ]]; then
    echo "$preferred"
    return
  fi
  find "$DIST_DIR" -maxdepth 1 -type f -name "*.dmg" | sort | head -n 1 || true
}

require_cmd codesign
require_cmd spctl
require_cmd xcrun

if [[ -z "$APP_PATH" ]]; then
  APP_PATH="$(resolve_default_app)"
fi
if [[ -z "$APP_PATH" || ! -d "$APP_PATH" ]]; then
  echo "App bundle not found. Pass --app <path>." >&2
  exit 1
fi

APP_BASENAME="$(basename "$APP_PATH" .app)"

if [[ "$SKIP_DMG" -eq 0 && -z "$DMG_PATH" ]]; then
  DMG_PATH="$(resolve_default_dmg "$APP_BASENAME")"
fi

echo "Release check target:"
echo "  App: $APP_PATH"
if [[ "$SKIP_DMG" -eq 1 ]]; then
  echo "  DMG: (skipped)"
else
  echo "  DMG: ${DMG_PATH:-<not found>}"
fi
echo

run_step "codesign verify app" \
  codesign --verify --deep --strict --verbose=2 "$APP_PATH"

run_step "spctl assess app" \
  spctl -a -t exec -vv "$APP_PATH"

run_step "stapler validate app" \
  xcrun stapler validate "$APP_PATH"

if [[ "$SKIP_DMG" -eq 0 ]]; then
  if [[ -z "$DMG_PATH" || ! -f "$DMG_PATH" ]]; then
    echo "DMG not found. Pass --dmg <path> or use --skip-dmg." >&2
    exit 1
  fi

  run_step "spctl assess dmg" \
    spctl -a -t open --context context:primary-signature -vv "$DMG_PATH"

  run_step "stapler validate dmg" \
    xcrun stapler validate "$DMG_PATH"
fi

echo "✅ Release checks passed."
