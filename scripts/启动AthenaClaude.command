#!/bin/zsh
# Double-click to open AthenaClaude. Its data set (~/Library/Application Support/AthenaClaude) is fixed inside the app;
# run regenerate-athenaclaude.mts to rebuild the app after changing it.
set -euo pipefail
unset ELECTRON_RUN_AS_NODE
unset DSH_SHELL DSH_PROFILE DSH_PROFILE_DIR DSH_SESSION_ID DSH_WEB_URL
exec "$HOME/Applications/AthenaClaude.app/Contents/MacOS/AthenaDev"
