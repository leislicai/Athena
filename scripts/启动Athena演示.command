#!/bin/zsh
# Double-click to open the demo data set in the Athena development app.
set -euo pipefail
export ATHENA_DATA_DIR="$HOME/Library/Application Support/Athena 演示"
exec "$(cd "$(dirname "$0")" && pwd)/run-athena-desktop.sh"
