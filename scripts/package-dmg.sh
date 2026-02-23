#!/bin/bash
# Package/sign/notarize/staple DMG from an existing app bundle.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
SIMPLECLAW_SKIP_APP_PHASE=1 bash "$SCRIPT_DIR/sign-and-package.sh"
