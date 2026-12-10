#!/usr/bin/env bash
# MediaDesk one-click installer (Maitian-style, no .app bundle / no signing):
# installs the single binary to ~/mediadesk, registers a launchd daemon
# (auto-restart, starts at login), and opens the web dashboard.
# Usage:
#   ./install.sh              install + start now
#   ./install.sh --uninstall  stop daemon and remove its launchd plist
# Env overrides:
#   INSTALL_DIR          install directory (default ~/mediadesk)
#   MEDIADESK_PORT       dashboard port (default 17654)
#   MEDIADESK_LAUNCHD_LABEL  launchd label (default com.mediadesk.daemon)
#   MEDIADESK_DOWNLOAD_URL   URL of mediadesk-go binary if not beside this script
#   MEDIADESK_NO_OPEN=1  do not open the browser at the end
set -euo pipefail

INSTALL_DIR="${INSTALL_DIR:-$HOME/mediadesk}"
PORT="${MEDIADESK_PORT:-17654}"
LABEL="${MEDIADESK_LAUNCHD_LABEL:-com.mediadesk.daemon}"
PLIST="$HOME/Library/LaunchAgents/${LABEL}.plist"
HEALTH_URL="http://127.0.0.1:${PORT}/api/health"
DASHBOARD_URL="http://127.0.0.1:${PORT}/"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd)"

uninstall() {
  if launchctl print "gui/$(id -u)/${LABEL}" >/dev/null 2>&1; then
    launchctl bootout "gui/$(id -u)/${LABEL}" >/dev/null 2>&1 || true
    echo "已停止守护进程：${LABEL}"
  fi
  rm -f "$PLIST"
  echo "已移除自启配置：${PLIST}"
  echo "保留：${INSTALL_DIR}/mediadesk-go 与 ~/MediaDeskWorkspace 数据（未删除）"
}

if [ "${1:-}" = "--uninstall" ]; then
  uninstall
  exit 0
fi

# --- locate / fetch the binary ---
BIN_SRC=""
if [ -x "$SCRIPT_DIR/mediadesk-go" ]; then
  BIN_SRC="$SCRIPT_DIR/mediadesk-go"
elif [ -x "$SCRIPT_DIR/../mediadesk-go" ]; then
  BIN_SRC="$SCRIPT_DIR/../mediadesk-go"
elif [ -n "${MEDIADESK_DOWNLOAD_URL:-}" ]; then
  TMP_BIN="$(mktemp -t mediadesk-go.XXXXXX)"
  echo "正在下载 MediaDesk 二进制：${MEDIADESK_DOWNLOAD_URL}"
  curl -fsSL "$MEDIADESK_DOWNLOAD_URL" -o "$TMP_BIN"
  chmod +x "$TMP_BIN"
  BIN_SRC="$TMP_BIN"
else
  echo "没有找到 mediadesk-go 二进制。" >&2
  echo "请把本脚本与 mediadesk-go 放在同一目录（zip 包已包含），" >&2
  echo "或在仓库根目录先运行 make build 生成 ./mediadesk-go。" >&2
  exit 1
fi

# --- install binary ---
mkdir -p "$INSTALL_DIR" "$HOME/Library/LaunchAgents"
cp "$BIN_SRC" "$INSTALL_DIR/mediadesk-go"
chmod +x "$INSTALL_DIR/mediadesk-go"
# No signing is involved; just clear any download quarantine marker so
# launchd/Terminal can execute our own installed copy without prompts.
xattr -dr com.apple.quarantine "$INSTALL_DIR/mediadesk-go" 2>/dev/null || true
cp "$SCRIPT_DIR/start-mediadesk.command" "$INSTALL_DIR/" 2>/dev/null || true
cp "$SCRIPT_DIR/install.sh" "$INSTALL_DIR/" 2>/dev/null || true
echo "已安装：${INSTALL_DIR}/mediadesk-go"

# --- launchd daemon plist ---
# Optional pass-through of explicit workspace/user-data overrides only.
ENV_BLOCK=""
if [ -n "${MEDIADESK_WORKSPACE:-}" ] || [ -n "${MEDIADESK_USER_DATA:-}" ]; then
  ENV_BLOCK="<key>EnvironmentVariables</key><dict>"
  [ -n "${MEDIADESK_WORKSPACE:-}" ] && ENV_BLOCK="${ENV_BLOCK}<key>MEDIADESK_WORKSPACE</key><string>${MEDIADESK_WORKSPACE}</string>"
  [ -n "${MEDIADESK_USER_DATA:-}" ] && ENV_BLOCK="${ENV_BLOCK}<key>MEDIADESK_USER_DATA</key><string>${MEDIADESK_USER_DATA}</string>"
  ENV_BLOCK="${ENV_BLOCK}</dict>"
fi

cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${INSTALL_DIR}/mediadesk-go</string>
    <string>--serve</string>
    <string>127.0.0.1:${PORT}</string>
  </array>
  <key>WorkingDirectory</key><string>${INSTALL_DIR}</string>
  ${ENV_BLOCK}
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>${INSTALL_DIR}/daemon.log</string>
  <key>StandardErrorPath</key><string>${INSTALL_DIR}/daemon.log</string>
</dict>
</plist>
PLIST
plutil -lint "$PLIST" >/dev/null
echo "已写入自启配置：${PLIST}"

# --- (re)start daemon ---
launchctl bootout "gui/$(id -u)/${LABEL}" >/dev/null 2>&1 || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
launchctl kickstart -k "gui/$(id -u)/${LABEL}" >/dev/null 2>&1 || true
echo "守护进程已启动（日志：${INSTALL_DIR}/daemon.log）"

# --- wait for health ---
ok=""
for _ in $(seq 1 30); do
  if curl -fsS "$HEALTH_URL" >/dev/null 2>&1; then
    ok=1
    break
  fi
  sleep 0.5
done
if [ -z "$ok" ]; then
  echo "服务未在预期时间内就绪，最近日志：" >&2
  tail -n 20 "$INSTALL_DIR/daemon.log" >&2 2>/dev/null || true
  exit 1
fi
echo "服务就绪：${HEALTH_URL}"

if [ "${MEDIADESK_NO_OPEN:-}" != "1" ]; then
  open "$DASHBOARD_URL" >/dev/null 2>&1 || true
fi
echo ""
echo "MediaDesk 已安装完成，仪表盘：${DASHBOARD_URL}"
echo "守护进程：${LABEL}（开机自启、异常自动重启）"
echo "卸载守护：${INSTALL_DIR}/install.sh --uninstall"
