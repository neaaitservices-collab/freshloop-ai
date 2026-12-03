#!/usr/bin/env bash
# Local DB dump — see docs/DEPLOYMENT.md §7
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
exec node "$ROOT/scripts/backup-db.mjs" "$@"