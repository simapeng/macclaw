#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
TARGET_DIR="$ROOT_DIR/resources/claude"
TMP_DIR="$(mktemp -d)"

mkdir -p "$TARGET_DIR"

cleanup() {
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

curl -fsSL https://claude.ai/install.sh | bash

CLAUDE_BIN="$(command -v claude || true)"
if [[ -z "$CLAUDE_BIN" ]]; then
  if [[ -x "$HOME/.local/bin/claude" ]]; then
    CLAUDE_BIN="$HOME/.local/bin/claude"
  elif [[ -x "$HOME/bin/claude" ]]; then
    CLAUDE_BIN="$HOME/bin/claude"
  fi
fi

if [[ -z "$CLAUDE_BIN" ]]; then
  echo "Claude CLI not found after install." >&2
  exit 1
fi

cp "$CLAUDE_BIN" "$TARGET_DIR/claude"
chmod 755 "$TARGET_DIR/claude"
