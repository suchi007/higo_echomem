#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

cd "$PROJECT_DIR"

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js not found. Please install Node.js 18+ first."
  exit 1
fi

if [[ ! -d node_modules ]]; then
  echo "[INFO] Installing dependencies..."
  npm install
fi

echo "[INFO] Starting sample memory plugin on port ${PORT:-31030}"
node server.js
