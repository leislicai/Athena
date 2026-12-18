#!/bin/zsh
# Use only the matching development shell and its existing workspace.
set -euo pipefail
unset ELECTRON_RUN_AS_NODE
unset DSH_SHELL DSH_PROFILE DSH_PROFILE_DIR DSH_SESSION_ID DSH_WEB_URL
root="${0:A:h:h}"
app="$HOME/Applications/Athena.app"
stamp="$app/Contents/Resources/dsh-development.json"
if [[ -f "$stamp" && "$(/usr/bin/plutil -extract appRoot raw -o - "$stamp")" == "$root/vendor/deepseek-harness/apps/desktop" ]]; then
  exec /usr/bin/open "$app"
fi
exec "$root/vendor/deepseek-harness/apps/desktop/.desktop-build/development/Athena Dev.app/Contents/MacOS/AthenaDev"
