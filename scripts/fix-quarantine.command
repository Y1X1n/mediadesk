#!/bin/bash
# One-click quarantine removal for MediaDesk.app (no Apple certificate used).
# Run this once after copying MediaDesk.app out of the DMG if macOS says
# "cannot be opened" / "Apple cannot check it for malicious software".
set -u

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
CANDIDATES=(
  "$SCRIPT_DIR/MediaDesk.app"
  "/Applications/MediaDesk.app"
  "$HOME/Desktop/MediaDesk.app"
  "$HOME/Downloads/MediaDesk.app"
)

found=0
for app in "${CANDIDATES[@]}"; do
  if [ -d "$app" ]; then
    found=1
    if xattr -dr com.apple.quarantine "$app" 2>/dev/null; then
      echo "已解除隔离属性：$app"
    else
      echo "未能完全解除（可能本来就没有隔离属性）：$app"
    fi
    # Re-apply the local ad-hoc signature seal so the bundle is consistent.
    codesign --force --deep --options runtime --timestamp=none \
      --identifier com.mediadesk.desktop --sign - "$app" >/dev/null 2>&1 || true
    echo "现在可以正常双击打开 MediaDesk.app 了。"
  fi
done

if [ "$found" -eq 0 ]; then
  echo "没有找到 MediaDesk.app。请先把 DMG 里的 MediaDesk.app 拖到“应用程序”文件夹，再运行本脚本。"
fi

echo ""
echo "按回车键关闭本窗口…"
read -r _
