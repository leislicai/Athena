#!/bin/zsh
# Launch the Athena development desktop app against one data set.
# ATHENA_DATA_DIR is the data set folder: the Electron userData directory holding dsh-home/ and personal-memory/.
# The default is the demo data set. Two apps must not run against the same data set at once.
set -euo pipefail
ATHENA_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DSH="$ATHENA_ROOT/vendor/deepseek-harness"
PNPM_PINNED="$ATHENA_ROOT/.tooling/corepack/v1/pnpm/11.28.5/bin/pnpm.cjs"
ATHENA_DATA_DIR="${ATHENA_DATA_DIR:-$HOME/Library/Application Support/Athena 演示}"
export DSH_HOME="$ATHENA_DATA_DIR/dsh-home"
unset DSH_ATHENA_PERSONAL ATHENA_PERSONAL_HOME ATHENA_DOCUMENTS_ROOT
if [[ -f "$ATHENA_DATA_DIR/profile.json" ]]; then
  [[ "$(/usr/bin/plutil -extract version raw -o - "$ATHENA_DATA_DIR/profile.json")" == 1 &&
     "$(/usr/bin/plutil -extract sessions raw -o - "$ATHENA_DATA_DIR/profile.json")" == jsonl ]] || { print -u2 '无法识别个人数据格式'; exit 1; }
  export ATHENA_PERSONAL_HOME="$DSH_HOME"
fi
export DSH_DESKTOP_USER_DATA_DIR="$ATHENA_DATA_DIR"
if [[ -n "${ATHENA_PERSONAL_HOME:-}" ]]; then export DSH_DESKTOP_USER_DATA_DIR="$ATHENA_DATA_DIR/desktop"; fi
export DSH_DESKTOP_PRODUCT=athena
# The launch shell may itself run inside an Electron Node child; the desktop app must start as a GUI process,
# and inherited DSH session markers must not follow the development Host.
unset ELECTRON_RUN_AS_NODE
unset DSH_SHELL DSH_PROFILE DSH_PROFILE_DIR DSH_SESSION_ID DSH_WEB_URL
# One business window: the development shell must not open its extra DevTools window.
export DSH_DESKTOP_OPEN_DEVTOOLS=0
cd "$DSH"
if [[ "${1:-}" == "--build" ]]; then
  exec node "$PNPM_PINNED" --filter @deepseek-ai/dsh-desktop run build
fi
if [[ ! -d "$DSH_HOME" ]]; then
  print -u2 "athena: data set not found: $DSH_HOME"
  exit 1
fi
exec node "$PNPM_PINNED" --filter @deepseek-ai/dsh-desktop run start
