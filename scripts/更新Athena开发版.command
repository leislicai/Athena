#!/bin/zsh
# Install the existing local Electron development shell. Do not build or install a release.
set -euo pipefail
root="${0:A:h:h}"
if [[ ! -e "$root/vendor/deepseek-harness/apps/desktop" ]]; then
  root="$HOME/Documents/Vault/products/FDE/03_研发代码/athena"
fi
desktop="$root/vendor/deepseek-harness/apps/desktop"
sourceApp="$desktop/.desktop-build/development/Athena Dev.app"
lsregister=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
dest="$HOME/Applications"
dry=0
if [[ "${1:-}" == --verify ]]; then
  dry=1
  dest="$(mktemp -d "${TMPDIR:-/tmp}/athena-install-test.XXXXXX")"
fi
target="$dest/Athena.app"
old="$dest/AthenaClaude.app"
function stop_install { print -u2 -- "$1"; exit 1; }
function plist_value { /usr/bin/plutil -extract "$2" raw -o - "$1/Contents/Info.plist"; }
function stamp_value { /usr/bin/plutil -extract "$2" raw -o - "$1/Contents/Resources/dsh-development.json"; }
personal="$HOME/Library/Application Support/Athena/Personal"
function check_workspace {
  [[ ! -L "$1" && -f "$1/Contents/Resources/dsh-development.json" &&
     "$(stamp_value "$1" appRoot)" == "$desktop" &&
     ( ( "$(stamp_value "$1" home)" == "$root/runtime/athena-home" &&
         "$(stamp_value "$1" userData)" == "$root/runtime/athena-desktop-userdata" ) ||
       ( "$(stamp_value "$1" home)" == "$personal/dsh-home" &&
         "$(stamp_value "$1" userData)" == "$personal/desktop" ) ) &&
     "$(plist_value "$1" CFBundleExecutable)" == AthenaDev ]] ||
     stop_install "此启动器不属于当前工作区，已停止：$1"
}
function verify_app {
  check_workspace "$1"
  [[ "$(plist_value "$1" CFBundleName)" == Athena && "$(plist_value "$1" CFBundleDisplayName)" == Athena &&
     "$(plist_value "$1" CFBundleIconFile)" == Athena.icns ]] || stop_install '开发版名称或图标不匹配。'
  /usr/bin/cmp "$desktop/resources/athena/Athena.icns" "$1/Contents/Resources/Athena.icns"
  /usr/bin/codesign --verify --deep --strict "$1"
  /bin/sh -n "$1/Contents/MacOS/AthenaDev"
}
verify_app "$sourceApp"
if (( dry )) && [[ -d "$HOME/Applications/AthenaClaude.app" ]]; then
  check_workspace "$HOME/Applications/AthenaClaude.app"
  [[ "$(plist_value "$HOME/Applications/AthenaClaude.app" CFBundleIdentifier)" == "$(plist_value "$sourceApp" CFBundleIdentifier)" ]] || stop_install '旧启动器与本工作区不匹配。'
fi
if [[ -e "$old" || -L "$old" ]]; then
  check_workspace "$old"
  [[ "$(plist_value "$old" CFBundleIdentifier)" == "$(plist_value "$sourceApp" CFBundleIdentifier)" ]] || stop_install '旧版应用标识不同，未更改。'
fi
if [[ -e "$target" || -L "$target" ]]; then
  check_workspace "$target"
  [[ "$(plist_value "$target" CFBundleIdentifier)" == com.athena.development.personal ]] || stop_install '存在另一份 Athena.app，未覆盖。'
fi
if (( !dry )) && /usr/bin/pgrep -f '/(AthenaClaude|Athena Dev|Athena)\.app/Contents/MacOS/(Electron|AthenaDev)( |$)' >/dev/null; then
  stop_install '请保存工作并按 ⌘Q 退出 Athena 后，再双击此文件。'
fi
mkdir -p "$dest"
stage="$(mktemp -d "$dest/.athena-stage.XXXXXX")"
trap 'rmdir "$stage" 2>/dev/null || true' EXIT
new="$stage/Athena.app"
/usr/bin/ditto "$sourceApp" "$new"
/usr/bin/plutil -replace CFBundleIdentifier -string com.athena.development.personal "$new/Contents/Info.plist"
/usr/bin/plutil -replace NSMicrophoneUsageDescription -string 'Athena 需要使用麦克风，将你说的话转成可编辑的消息草稿。' "$new/Contents/Info.plist"
launcher="$new/Contents/MacOS/AthenaDev"
sed -i '' 's|^exec .*Contents/MacOS/Electron. |exec "$(dirname "$0")/Electron" |' "$launcher"
grep -qF 'exec "$(dirname "$0")/Electron" ' "$launcher" || stop_install '开发版启动脚本格式已变化。'
# The bootstrap path is disposable. Main selects the real profile after migration.
sed -i '' -e 's|^export DSH_HOME=.*|export DSH_ATHENA_PERSONAL=1|' \
  -e '/^export DSH_DESKTOP_USER_DATA_DIR=/d' \
  -e "s|'--user-data-dir=[^']*'|\"--user-data-dir=\\\$HOME/Library/Caches/Athena/Startup\"|" "$launcher"
if grep -qF '/runtime/athena-' "$launcher"; then stop_install '开发启动器仍在使用旧数据目录。'; fi
/usr/bin/plutil -replace home -string "$personal/dsh-home" "$new/Contents/Resources/dsh-development.json"
/usr/bin/plutil -replace userData -string "$personal/desktop" "$new/Contents/Resources/dsh-development.json"
/usr/bin/plutil -replace launcher -string "$(cat "$launcher")" "$new/Contents/Resources/dsh-development.json"
/usr/bin/plutil -convert json "$new/Contents/Resources/dsh-development.json"
/usr/bin/codesign --force --deep --sign - "$new"
verify_app "$new"
if [[ -d "$target" ]]; then mv "$target" "$stage/previous.bundle"; fi
if ! mv "$new" "$target"; then
  if [[ -d "$stage/previous.bundle" ]]; then mv "$stage/previous.bundle" "$target"; fi
  stop_install '无法安装开发版。'
fi
verify_app "$target"
if (( dry )); then
  print "已验证开发启动器：$target"
  exit 0
fi
if [[ -d "$old" ]]; then
  "$lsregister" -u "$old" || true
  /usr/bin/trash "$old"
fi
if [[ -d "$stage/previous.bundle" ]]; then /usr/bin/trash "$stage/previous.bundle"; fi
"$lsregister" -u "$sourceApp" || true
touch "$target"
"$lsregister" -f "$target" || print '应用已安装，系统索引稍后更新。'
/usr/bin/mdimport "$target" || true
print 'Athena 开发版已更新，仍使用原来的会话和资料。'
/usr/bin/open "$target"
