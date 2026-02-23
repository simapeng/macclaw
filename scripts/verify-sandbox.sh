#!/bin/bash
# Verify that MacClaw is signed and sandboxed with strict file access.

set -euo pipefail

echo "🔍 MacClaw sandbox verification"
echo "================================="
echo ""

DEFAULT_APP_PATH="$(find ./dist-pack/mac-arm64 -maxdepth 1 -type d -name "*.app" | head -n 1)"
if [ -z "$DEFAULT_APP_PATH" ]; then
  DEFAULT_APP_PATH="./dist-pack/mac-arm64/MacClaw.app"
fi
APP_PATH="${1:-$DEFAULT_APP_PATH}"

if [ ! -d "$APP_PATH" ]; then
  echo "❌ Missing app: $APP_PATH"
  echo "Run: pnpm dist"
  exit 1
fi

echo "[1/4] Verify signature..."
codesign --verify --deep --strict --verbose=2 "$APP_PATH" >/dev/null
echo "✅ Signature OK"

echo "[2/4] Read entitlements..."
ENTITLEMENTS="$(codesign -d --entitlements :- "$APP_PATH" 2>/dev/null || true)"
if [ -z "$ENTITLEMENTS" ]; then
  echo "❌ Failed to read entitlements"
  exit 1
fi
echo "✅ Entitlements loaded"

echo "[3/4] Check sandbox enabled..."
if ! echo "$ENTITLEMENTS" | grep -q "com.apple.security.app-sandbox"; then
  echo "❌ com.apple.security.app-sandbox missing"
  exit 1
fi
echo "✅ App Sandbox enabled"

echo "[4/4] Check forbidden file entitlements..."
FORBIDDEN_KEYS=(
  "com.apple.security.files.user-selected.read-write"
  "com.apple.security.files.user-selected.read-only"
  "com.apple.security.files.downloads.read-write"
  "com.apple.security.files.downloads.read-only"
  "com.apple.security.files.home-relative-path.read-write"
  "com.apple.security.files.home-relative-path.read-only"
)
for key in "${FORBIDDEN_KEYS[@]}"; do
  if echo "$ENTITLEMENTS" | grep -q "$key"; then
    echo "❌ Forbidden file entitlement found: $key"
    exit 1
  fi
done
echo "✅ No extra file access entitlements found"

echo ""
echo "Sandbox entitlements snapshot:"
echo "$ENTITLEMENTS" | grep "com.apple.security" || true
echo ""
echo "✅ Verification passed"
