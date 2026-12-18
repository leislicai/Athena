#!/bin/zsh
# Launch the Athena web Host (profile athena, port 8792) against one data set; ATHENA_DATA_DIR as in run-athena-desktop.sh.
set -euo pipefail
ATHENA_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DSH="$ATHENA_ROOT/vendor/deepseek-harness"
ATHENA_DATA_DIR="${ATHENA_DATA_DIR:-$HOME/Library/Application Support/Athena 演示}"
export DSH_HOME="$ATHENA_DATA_DIR/dsh-home"
unset DSH_ATHENA_PERSONAL ATHENA_PERSONAL_HOME ATHENA_DOCUMENTS_ROOT
if [[ -f "$ATHENA_DATA_DIR/profile.json" ]]; then
  [[ "$(/usr/bin/plutil -extract version raw -o - "$ATHENA_DATA_DIR/profile.json")" == 1 &&
     "$(/usr/bin/plutil -extract sessions raw -o - "$ATHENA_DATA_DIR/profile.json")" == jsonl ]] || { print -u2 '无法识别个人数据格式'; exit 1; }
  export ATHENA_PERSONAL_HOME="$DSH_HOME"
fi
# Restricted shells cannot write the default corepack cache; keep it workspace-local.
export COREPACK_HOME="${COREPACK_HOME:-$ATHENA_ROOT/.tooling/corepack}"
if [[ ! -d "$DSH_HOME" ]]; then
  print -u2 "athena: data set not found: $DSH_HOME"
  exit 1
fi
cd "$DSH"
exec corepack pnpm dsh --profile athena --no-open --port 8792 "$@"
