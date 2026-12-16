#!/bin/sh
# 手动启动本轮 Athena，沿用现有会话、资料和工作数据。
ATHENA_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export DSH_HOME="$ATHENA_ROOT/runtime/athena-home"
export ATHENA_LIBRARY_ROOT="$ATHENA_ROOT/vendor/deepseek-harness/.tooling/m3a-acceptance/library"
export ATHENA_INIT_DEBUG="0"
exec "$ATHENA_ROOT/vendor/deepseek-harness/apps/desktop/.desktop-build/development/Athena Dev.app/Contents/MacOS/AthenaDev" \
  --user-data-dir="$ATHENA_ROOT/runtime/athena-desktop-userdata" \
  > "$ATHENA_ROOT/vendor/deepseek-harness/.tooling/m4a-manual-host.log" 2>&1
