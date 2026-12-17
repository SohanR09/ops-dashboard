#!/usr/bin/env bash
# One command to install and start: ./run.sh
# Set PORT to change the port: PORT=4000 ./run.sh
set -euo pipefail

cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed. Install Node 20 or newer from https://nodejs.org and try again." >&2
  exit 1
fi

major="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$major" -lt 20 ]; then
  echo "Node 20 or newer is needed (found $(node -v))." >&2
  exit 1
fi

exec node scripts/start.js
