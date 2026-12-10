#!/bin/bash
# Double-click launcher (Maitian-style): run the binary next to this script,
# or the installed copy under ~/mediadesk. The binary opens its dedicated
# Chrome --app window itself; keep this Terminal window open while using it.
set -u

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

BIN=""
if [ -x "$SCRIPT_DIR/mediadesk-go" ]; then
  BIN="$SCRIPT_DIR/mediadesk-go"
elif [ -x "$HOME/mediadesk/mediadesk-go" ]; then
  BIN="$HOME/mediadesk/mediadesk-go"
else
  echo "没有找到 mediadesk-go。"
  echo "请先运行同目录的 install.sh 完成一键安装，或把 mediadesk-go 放到本脚本同目录。"
  echo "按回车键关闭…"; read -r _
  exit 1
fi

# No signing involved: clear any download quarantine marker on our own binary
# so double-click launch works without Gatekeeper prompts.
xattr -dr com.apple.quarantine "$BIN" 2>/dev/null || true

exec "$BIN" "$@"
