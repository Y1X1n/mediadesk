#!/bin/bash
set -euo pipefail
umask 077
directory="$(cd "$(dirname "$0")" && pwd)"
binary="$directory/mediadesk-editorial"
if [[ ! -x "$binary" ]]; then
  binary="$directory/../build/director/mediadesk-editorial"
fi
if [[ ! -x "$binary" ]]; then
  printf '%s\n' '请先在项目目录执行 make editorial-build。'
  exit 1
fi
export MEDIADESK_USER_DATA="$HOME/Library/Application Support/MediaDesk Editorial"
export MEDIADESK_WORKSPACE="$HOME/MediaDeskEditorialWorkspace"
export MEDIADESK_NO_UPDATE_CHECK=1
mkdir -p "$MEDIADESK_USER_DATA" "$MEDIADESK_WORKSPACE"
if [[ ! -f "$MEDIADESK_USER_DATA/bridge.json" ]]; then
  printf '{"port":39279,"token":"%s"}\n' "$(openssl rand -hex 24)" > "$MEDIADESK_USER_DATA/bridge.json"
fi
exec "$binary" --chrome --port 18659
