#!/bin/zsh
set -euo pipefail
ATHENA_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export DSH_HOME="$ATHENA_ROOT/runtime/home"
export MEOW_MEMORY_HOME="$ATHENA_ROOT/runtime/memory"
ATHENA_CLI="${ATHENA_DSH_CLI:-/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh}"
if [[ "${1:-}" == "--verify-memory" ]]; then
  exec "$ATHENA_CLI" --profile web --patch "$ATHENA_ROOT/scripts/memory-smoke.patch.yml" --no-open --port 8791
fi
exec "$ATHENA_CLI" --profile web --no-open --port 8791
