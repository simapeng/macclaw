#!/bin/bash
# Sign and (optionally) notarize/staple the app bundle only.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
SIMPLECLAW_SKIP_DMG_PHASE=1 bash "$SCRIPT_DIR/sign-and-package.sh"
