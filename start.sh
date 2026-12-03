#!/bin/sh
# Linux / macOS start script. Usage: ./start.sh
cd "$(dirname "$0")"
if [ -f .env ]; then set -a; . ./.env; set +a; fi
exec node server/server.js
