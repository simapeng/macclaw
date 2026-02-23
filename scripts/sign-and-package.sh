#!/bin/bash
# Sign MacClaw and package DMG.
# Default: non-sandbox signing for direct DMG distribution.
# Set SIMPLECLAW_ENABLE_SANDBOX=1 to apply sandbox entitlements.

set -euo pipefail

NOTARIZE="${SIMPLECLAW_NOTARIZE:-0}"
ENABLE_SANDBOX="${SIMPLECLAW_ENABLE_SANDBOX:-0}"
TIMESTAMP_MODE="${SIMPLECLAW_CODESIGN_TIMESTAMP:-auto}"
SKIP_APP_PHASE="${SIMPLECLAW_SKIP_APP_PHASE:-0}"
SKIP_DMG_PHASE="${SIMPLECLAW_SKIP_DMG_PHASE:-0}"
NOTARY_PROFILE="${SIMPLECLAW_NOTARY_PROFILE:-${NOTARYTOOL_PROFILE:-}}"
NOTARY_KEY="${SIMPLECLAW_NOTARY_KEY:-${NOTARYTOOL_KEY:-}}"
NOTARY_KEY_ID="${SIMPLECLAW_NOTARY_KEY_ID:-${NOTARYTOOL_KEY_ID:-}}"
NOTARY_ISSUER="${SIMPLECLAW_NOTARY_ISSUER:-${NOTARYTOOL_ISSUER:-}}"

if [ "$SKIP_APP_PHASE" != "0" ] && [ "$SKIP_APP_PHASE" != "1" ]; then
  echo "❌ SIMPLECLAW_SKIP_APP_PHASE must be 0 or 1"
  exit 1
fi
if [ "$SKIP_DMG_PHASE" != "0" ] && [ "$SKIP_DMG_PHASE" != "1" ]; then
  echo "❌ SIMPLECLAW_SKIP_DMG_PHASE must be 0 or 1"
  exit 1
fi

RUN_APP_PHASE=1
RUN_DMG_PHASE=1
if [ "$SKIP_APP_PHASE" = "1" ]; then
  RUN_APP_PHASE=0
fi
if [ "$SKIP_DMG_PHASE" = "1" ]; then
  RUN_DMG_PHASE=0
fi
if [ "$RUN_APP_PHASE" = "0" ] && [ "$RUN_DMG_PHASE" = "0" ]; then
  echo "❌ Both app and DMG phases are disabled"
  exit 1
fi
if [ "$ENABLE_SANDBOX" = "1" ]; then
  ENTITLEMENTS_MAIN_DEFAULT="entitlements.mac.plist"
  ENTITLEMENTS_INHERIT_DEFAULT="entitlements.inherit.plist"
else
  # Non-sandbox distribution still needs JIT/runtime entitlements on arm64,
  # otherwise Electron/V8 can crash at startup under hardened runtime.
  ENTITLEMENTS_MAIN_DEFAULT="entitlements-no-sandbox.plist"
  ENTITLEMENTS_INHERIT_DEFAULT="entitlements-no-sandbox.plist"
fi
ENTITLEMENTS_MAIN="${SIMPLECLAW_ENTITLEMENTS_MAIN:-$ENTITLEMENTS_MAIN_DEFAULT}"
ENTITLEMENTS_INHERIT="${SIMPLECLAW_ENTITLEMENTS_INHERIT:-$ENTITLEMENTS_INHERIT_DEFAULT}"
OUTPUT_DIR="${SIMPLECLAW_OUTPUT_DIR:-dist-pack}"
ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
NOTARY_SCRIPT="${SIMPLECLAW_NOTARY_SCRIPT:-$ROOT_DIR/scripts/notarize-mac-artifact.sh}"

find_default_app_path() {
  local app_root="$1"
  find "$app_root" -maxdepth 1 -type d -name "*.app" | head -n 1
}

DEFAULT_APP_ROOT="$OUTPUT_DIR/mac-arm64"
DEFAULT_APP_PATH="$(find_default_app_path "$DEFAULT_APP_ROOT" || true)"
if [ -z "$DEFAULT_APP_PATH" ]; then
  DEFAULT_APP_PATH="$DEFAULT_APP_ROOT/MacClaw.app"
fi

APP_PATH="${SIMPLECLAW_APP_PATH:-$DEFAULT_APP_PATH}"
APP_BASENAME="$(basename "$APP_PATH" .app)"
DMG_PATH="${SIMPLECLAW_DMG_PATH:-$OUTPUT_DIR/$APP_BASENAME-signed.dmg}"
DMG_VOLNAME="${SIMPLECLAW_DMG_VOLNAME:-$APP_BASENAME Installer 0.1.0}"
NOTARY_ZIP_PATH="${SIMPLECLAW_NOTARY_ZIP_PATH:-$OUTPUT_DIR/$APP_BASENAME-notary.zip}"

pick_signing_identity() {
  local pattern="$1"
  security find-identity -v -p codesigning 2>/dev/null | awk -F'"' -v p="$pattern" '$2 ~ p { print $2; exit }'
}

profile_usable() {
  local profile="$1"
  [ -n "$profile" ] || return 1
  xcrun notarytool history --keychain-profile "$profile" >/dev/null 2>&1
}

CERT="${SIMPLECLAW_CODESIGN_IDENTITY:-}"
if [ -z "$CERT" ]; then
  if [ "$NOTARIZE" = "1" ]; then
    CERT="$(pick_signing_identity "Developer ID Application")"
    if [ -z "$CERT" ]; then
      CERT="$(pick_signing_identity "Apple Development")"
    fi
  else
    CERT="$(pick_signing_identity "Apple Development")"
    if [ -z "$CERT" ]; then
      CERT="$(pick_signing_identity "Developer ID Application")"
    fi
  fi
fi

if [ -z "$CERT" ]; then
  echo "❌ No usable code signing identity found."
  echo "   Set SIMPLECLAW_CODESIGN_IDENTITY explicitly."
  exit 1
fi

if [ "$NOTARIZE" = "1" ] && [ -z "$NOTARY_PROFILE" ]; then
  for candidate in simpleclaw-notary openclaw-notary; do
    if profile_usable "$candidate"; then
      NOTARY_PROFILE="$candidate"
      break
    fi
  done
fi

is_developer_id=0
if [[ "$CERT" == *"Developer ID Application"* ]]; then
  is_developer_id=1
fi

timestamp_args=()
case "$TIMESTAMP_MODE" in
  auto)
    if [ "$is_developer_id" = "1" ]; then
      timestamp_args=(--timestamp)
    else
      timestamp_args=(--timestamp=none)
    fi
    ;;
  on)
    timestamp_args=(--timestamp)
    ;;
  off)
    timestamp_args=(--timestamp=none)
    ;;
  *)
    echo "❌ Invalid SIMPLECLAW_CODESIGN_TIMESTAMP=$TIMESTAMP_MODE (expected: auto|on|off)"
    exit 1
    ;;
esac

echo "🔐 $APP_BASENAME signing and packaging"
echo "==================================="
echo "Identity: $CERT"
echo "App: $APP_PATH"
if [ "$ENABLE_SANDBOX" = "1" ]; then
  echo "Mode: sandbox"
else
  echo "Mode: non-sandbox"
fi
if [ "$NOTARIZE" = "1" ]; then
  echo "Notarization: enabled"
  if [ -n "$NOTARY_PROFILE" ]; then
    echo "Notary profile: $NOTARY_PROFILE"
  fi
else
  echo "Notarization: disabled"
fi
if [ "$RUN_APP_PHASE" = "1" ]; then
  echo "Run app phase: yes"
else
  echo "Run app phase: no"
fi
if [ "$RUN_DMG_PHASE" = "1" ]; then
  echo "Run DMG phase: yes"
else
  echo "Run DMG phase: no"
fi
echo ""

sign_plain() {
  local path="$1"
  codesign --force --sign "$CERT" --options runtime "${timestamp_args[@]}" "$path"
}

sign_with_entitlements() {
  local path="$1"
  local entitlements="$2"
  codesign --force --sign "$CERT" --options runtime "${timestamp_args[@]}" --entitlements "$entitlements" "$path"
}

is_macho_file() {
  local path="$1"
  file -b "$path" | grep -q "Mach-O"
}

signature_valid() {
  local path="$1"
  codesign --verify --strict --verbose=1 "$path" >/dev/null 2>&1
}

bundle_deep_valid() {
  local path="$1"
  codesign --verify --deep --strict --verbose=1 "$path" >/dev/null 2>&1
}

leaf_authority() {
  local path="$1"
  codesign -dvv "$path" 2>&1 | awk -F= '/^Authority=/{print $2; exit}'
}

current_entitlements() {
  local path="$1"
  codesign -d --entitlements :- "$path" 2>/dev/null || true
}

entitlements_has_key() {
  local entitlements_text="$1"
  local key="$2"
  echo "$entitlements_text" | grep -q "<key>$key</key>"
}

plist_has_key() {
  local plist_path="$1"
  local key="$2"
  plutil -p "$plist_path" 2>/dev/null | grep -q "\"$key\" =>"
}

entitlements_match_expected() {
  local path="$1"
  local expected_entitlements_path="$2"
  local current key

  current="$(current_entitlements "$path")"
  if [ -z "$current" ]; then
    return 1
  fi

  while IFS= read -r key; do
    [ -n "$key" ] || continue
    if ! entitlements_has_key "$current" "$key"; then
      return 1
    fi
  done < <(plutil -p "$expected_entitlements_path" 2>/dev/null | sed -n 's/.*"\([^"]*\)" =>.*/\1/p')

  # These keys must match expected mode exactly.
  if ! plist_has_key "$expected_entitlements_path" "com.apple.security.app-sandbox"; then
    if entitlements_has_key "$current" "com.apple.security.app-sandbox"; then
      return 1
    fi
  fi
  if ! plist_has_key "$expected_entitlements_path" "com.apple.security.inherit"; then
    if entitlements_has_key "$current" "com.apple.security.inherit"; then
      return 1
    fi
  fi

  return 0
}

needs_plain_sign() {
  local path="$1"
  local current_leaf
  if ! signature_valid "$path"; then
    return 0
  fi
  current_leaf="$(leaf_authority "$path" || true)"
  if [ "$current_leaf" != "$CERT" ]; then
    return 0
  fi
  return 1
}

needs_entitled_sign() {
  local path="$1"
  local expected_entitlements_path="$2"
  if needs_plain_sign "$path"; then
    return 0
  fi
  if ! entitlements_match_expected "$path" "$expected_entitlements_path"; then
    return 0
  fi
  return 1
}

SIGNED_OBJECTS=0
SKIPPED_OBJECTS=0

sign_plain_if_needed() {
  local path="$1"
  if needs_plain_sign "$path"; then
    sign_plain "$path"
    SIGNED_OBJECTS=$((SIGNED_OBJECTS + 1))
  else
    SKIPPED_OBJECTS=$((SKIPPED_OBJECTS + 1))
  fi
}

sign_with_entitlements_if_needed() {
  local path="$1"
  local entitlements_path="$2"
  if needs_entitled_sign "$path" "$entitlements_path"; then
    sign_with_entitlements "$path" "$entitlements_path"
    SIGNED_OBJECTS=$((SIGNED_OBJECTS + 1))
  else
    SKIPPED_OBJECTS=$((SKIPPED_OBJECTS + 1))
  fi
}

build_dmg_from_staging_app() {
  local stage_dir
  local stage_app
  stage_dir="$(mktemp -d "${TMPDIR:-/tmp}/simpleclaw-dmg-stage.XXXXXX")"
  trap 'rm -rf "$stage_dir"' RETURN
  stage_app="$stage_dir/$APP_BASENAME.app"
  cp -R "$APP_PATH" "$stage_app"
  chmod -RN "$stage_app" 2>/dev/null || true
  # Clear extended attributes on the staging copy to avoid hdiutil
  # "Operation not permitted" errors when copying into the mounted volume.
  if command -v xattr >/dev/null 2>&1; then
    xattr -rc "$stage_app" 2>/dev/null || true
  fi
  hdiutil create -volname "$DMG_VOLNAME" -srcfolder "$stage_app" -ov -format UDZO "$DMG_PATH" >/dev/null
}

if [ ! -d "$APP_PATH" ]; then
  echo "❌ Missing app bundle: $APP_PATH"
  exit 1
fi

if [ "$RUN_APP_PHASE" = "1" ] && [ ! -f "$ENTITLEMENTS_MAIN" ]; then
  echo "❌ Missing main entitlements: $ENTITLEMENTS_MAIN"
  exit 1
fi

if [ "$RUN_APP_PHASE" = "1" ] && [ ! -f "$ENTITLEMENTS_INHERIT" ]; then
  echo "❌ Missing inherit entitlements: $ENTITLEMENTS_INHERIT"
  exit 1
fi

FRAMEWORKS_ROOT="$APP_PATH/Contents/Frameworks"
RESOURCES_ROOT="$APP_PATH/Contents/Resources"
LOGIN_ITEMS_ROOT="$APP_PATH/Contents/Library/LoginItems"

if [ "$NOTARIZE" = "1" ]; then
  if [ "$is_developer_id" != "1" ]; then
    echo "❌ Notarization requires a Developer ID Application certificate."
    echo "   Current identity: $CERT"
    exit 1
  fi
  if ! command -v xcrun >/dev/null 2>&1; then
    echo "❌ xcrun not found. Install Xcode Command Line Tools first."
    exit 1
  fi
  if [ ! -x "$NOTARY_SCRIPT" ]; then
    echo "❌ Missing notarization script: $NOTARY_SCRIPT"
    exit 1
  fi
  if [ -n "$NOTARY_PROFILE" ]; then
    if ! xcrun notarytool history --keychain-profile "$NOTARY_PROFILE" >/dev/null 2>&1; then
      echo "❌ Notary profile not usable: $NOTARY_PROFILE"
      echo "   Run: xcrun notarytool store-credentials \"$NOTARY_PROFILE\" ..."
      exit 1
    fi
  elif [ -z "$NOTARY_KEY" ] || [ -z "$NOTARY_KEY_ID" ] || [ -z "$NOTARY_ISSUER" ]; then
    echo "❌ Notarization auth missing."
    echo "   Set SIMPLECLAW_NOTARY_PROFILE or SIMPLECLAW_NOTARY_KEY/SIMPLECLAW_NOTARY_KEY_ID/SIMPLECLAW_NOTARY_ISSUER."
    exit 1
  fi
fi

if [ "$RUN_APP_PHASE" = "1" ]; then
  FULL_RESIGN_REQUIRED=0
  if ! bundle_deep_valid "$APP_PATH"; then
    FULL_RESIGN_REQUIRED=1
  fi
  if [ "$FULL_RESIGN_REQUIRED" = "0" ] && needs_entitled_sign "$APP_PATH" "$ENTITLEMENTS_MAIN"; then
    FULL_RESIGN_REQUIRED=1
  fi
  if [ "$FULL_RESIGN_REQUIRED" = "0" ] && [ -d "$FRAMEWORKS_ROOT" ]; then
    while IFS= read -r -d '' helper; do
      if needs_entitled_sign "$helper" "$ENTITLEMENTS_INHERIT"; then
        FULL_RESIGN_REQUIRED=1
        break
      fi
    done < <(find "$FRAMEWORKS_ROOT" -maxdepth 1 -type d -name "*.app" -print0)
  fi
  if [ "$FULL_RESIGN_REQUIRED" = "0" ] && [ -d "$LOGIN_ITEMS_ROOT" ]; then
    while IFS= read -r -d '' login_item; do
      if needs_entitled_sign "$login_item" "$ENTITLEMENTS_INHERIT"; then
        FULL_RESIGN_REQUIRED=1
        break
      fi
    done < <(find "$LOGIN_ITEMS_ROOT" -maxdepth 1 -type d -name "*.app" -print0)
  fi

  if [ "$FULL_RESIGN_REQUIRED" = "1" ]; then
    echo "[1/8] Sign nested Mach-O files in Frameworks..."
    if [ -d "$FRAMEWORKS_ROOT" ]; then
      while IFS= read -r -d '' code_file; do
        if is_macho_file "$code_file"; then
          sign_plain_if_needed "$code_file"
        fi
      done < <(find "$FRAMEWORKS_ROOT" -type f -print0)
    fi

    echo "[2/8] Sign nested Mach-O files in Resources..."
    if [ -d "$RESOURCES_ROOT" ]; then
      while IFS= read -r -d '' code_file; do
        if is_macho_file "$code_file"; then
          sign_plain_if_needed "$code_file"
        fi
      done < <(find "$RESOURCES_ROOT" -type f -print0)
    fi

    echo "[3/8] Sign framework bundles..."
    if [ -d "$FRAMEWORKS_ROOT" ]; then
      while IFS= read -r -d '' framework; do
        sign_plain_if_needed "$framework"
      done < <(find "$FRAMEWORKS_ROOT" -type d -name "*.framework" -print0)
    fi

    echo "[4/8] Sign helper apps..."
    if [ -d "$FRAMEWORKS_ROOT" ]; then
      while IFS= read -r -d '' helper; do
        sign_with_entitlements_if_needed "$helper" "$ENTITLEMENTS_INHERIT"
      done < <(find "$FRAMEWORKS_ROOT" -maxdepth 1 -type d -name "*.app" -print0)
    fi

    if [ -d "$LOGIN_ITEMS_ROOT" ]; then
      while IFS= read -r -d '' login_item; do
        sign_with_entitlements_if_needed "$login_item" "$ENTITLEMENTS_INHERIT"
      done < <(find "$LOGIN_ITEMS_ROOT" -maxdepth 1 -type d -name "*.app" -print0)
    fi

    echo "[5/8] Sign main app..."
    sign_with_entitlements_if_needed "$APP_PATH" "$ENTITLEMENTS_MAIN"
  else
    echo "[1/8] Incremental check: existing app signatures valid, skip re-sign"
    SKIPPED_OBJECTS=$((SKIPPED_OBJECTS + 1))
  fi

  echo "[6/8] Verify signature..."
  codesign --verify --deep --strict --verbose=2 "$APP_PATH"

  echo "[7/8] Verify entitlements and library team IDs..."
  ENT_OUTPUT="$(codesign -d --entitlements :- "$APP_PATH" 2>/dev/null || true)"
  if [ "$ENABLE_SANDBOX" = "1" ]; then
    if ! echo "$ENT_OUTPUT" | grep -q "com.apple.security.app-sandbox"; then
      echo "❌ Sandbox entitlement missing after signing"
      exit 1
    fi
    for forbidden_key in \
      "com.apple.security.files.home-relative-path.read-write" \
      "com.apple.security.files.user-selected.read-write" \
      "com.apple.security.files.downloads.read-write"; do
      if echo "$ENT_OUTPUT" | grep -q "$forbidden_key"; then
        echo "❌ Found forbidden file entitlement: $forbidden_key"
        exit 1
      fi
    done
  else
    if echo "$ENT_OUTPUT" | grep -q "com.apple.security.app-sandbox"; then
      echo "❌ Unexpected sandbox entitlement present in non-sandbox mode"
      exit 1
    fi
    for required_key in \
      "com.apple.security.cs.allow-jit" \
      "com.apple.security.cs.allow-unsigned-executable-memory"; do
      if ! echo "$ENT_OUTPUT" | grep -q "$required_key"; then
        echo "❌ Missing required non-sandbox entitlement: $required_key"
        exit 1
      fi
    done
  fi

  APP_TEAM_ID="$(codesign -dvv "$APP_PATH" 2>&1 | awk -F= '/TeamIdentifier=/{print $2; exit}')"
  if [ -z "$APP_TEAM_ID" ] || [ "$APP_TEAM_ID" = "not set" ]; then
    echo "❌ Failed to resolve TeamIdentifier for app bundle"
    exit 1
  fi

  critical_libs=(
    "$APP_PATH/Contents/Frameworks/Electron Framework.framework/Versions/A/Libraries/libffmpeg.dylib"
    "$APP_PATH/Contents/Frameworks/Electron Framework.framework/Versions/A/Libraries/libEGL.dylib"
    "$APP_PATH/Contents/Frameworks/Electron Framework.framework/Versions/A/Libraries/libGLESv2.dylib"
    "$APP_PATH/Contents/Frameworks/Electron Framework.framework/Versions/A/Libraries/libvk_swiftshader.dylib"
    "$APP_PATH/Contents/Resources/app/node_modules/@lydell/node-pty-darwin-arm64/prebuilds/darwin-arm64/pty.node"
    "$APP_PATH/Contents/Resources/app/node_modules/@lydell/node-pty-darwin-arm64/prebuilds/darwin-arm64/spawn-helper"
  )
  for lib in "${critical_libs[@]}"; do
    if [ -f "$lib" ]; then
      LIB_TEAM_ID="$(codesign -dvv "$lib" 2>&1 | awk -F= '/TeamIdentifier=/{print $2; exit}')"
      if [ "$LIB_TEAM_ID" != "$APP_TEAM_ID" ]; then
        echo "❌ TeamIdentifier mismatch: $(basename "$lib") => $LIB_TEAM_ID (expected $APP_TEAM_ID)"
        exit 1
      fi
    fi
  done

  if [ "$ENABLE_SANDBOX" = "1" ]; then
    echo "$ENT_OUTPUT" | grep -E "com.apple.security.app-sandbox|com.apple.security.files" || true
  else
    echo "Non-sandbox mode: no app-sandbox entitlement."
  fi

  if [ "$NOTARIZE" = "1" ]; then
    echo "[8/10] Notarize and staple app..."
    rm -f "$NOTARY_ZIP_PATH"
    ditto -c -k --sequesterRsrc --keepParent "$APP_PATH" "$NOTARY_ZIP_PATH"
    (
      export NOTARYTOOL_PROFILE="$NOTARY_PROFILE"
      export NOTARYTOOL_KEY="$NOTARY_KEY"
      export NOTARYTOOL_KEY_ID="$NOTARY_KEY_ID"
      export NOTARYTOOL_ISSUER="$NOTARY_ISSUER"
      STAPLE_APP_PATH="$APP_PATH" "$NOTARY_SCRIPT" "$NOTARY_ZIP_PATH"
    )
    rm -f "$NOTARY_ZIP_PATH"
  fi
else
  echo "Skipping app sign/notarize phase (SIMPLECLAW_SKIP_APP_PHASE=1)"
fi

if [ "$RUN_DMG_PHASE" = "1" ]; then
  echo "[DMG] Build signed DMG..."
  mkdir -p "$OUTPUT_DIR"
  rm -f "$DMG_PATH"
  build_dmg_from_staging_app

  if [ "$NOTARIZE" = "1" ]; then
    echo "[DMG] Sign/notarize/staple DMG..."
    codesign --force --sign "$CERT" "${timestamp_args[@]}" "$DMG_PATH"
    (
      export NOTARYTOOL_PROFILE="$NOTARY_PROFILE"
      export NOTARYTOOL_KEY="$NOTARY_KEY"
      export NOTARYTOOL_KEY_ID="$NOTARY_KEY_ID"
      export NOTARYTOOL_ISSUER="$NOTARY_ISSUER"
      "$NOTARY_SCRIPT" "$DMG_PATH"
    )
  fi
else
  echo "Skipping DMG phase (SIMPLECLAW_SKIP_DMG_PHASE=1)"
fi

echo ""
echo "✅ Done"
echo "  App: $APP_PATH"
if [ "$RUN_DMG_PHASE" = "1" ]; then
  echo "  DMG: $DMG_PATH"
else
  echo "  DMG: (skipped)"
fi
echo "  Signed objects: $SIGNED_OBJECTS"
echo "  Skipped objects: $SKIPPED_OBJECTS"
if [ "$NOTARIZE" = "1" ]; then
  echo "  Notarized: yes"
fi
