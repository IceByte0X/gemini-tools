#!/bin/zsh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
export GEMINI_TOOLS_PORT="${GEMINI_TOOLS_PORT:-18460}"
NODE_BIN="$(command -v node || echo /opt/homebrew/bin/node)"
echo "Starting Gemini Tools backend on http://127.0.0.1:${GEMINI_TOOLS_PORT} ..."
exec "$NODE_BIN" "${ROOT}/server.mjs"
