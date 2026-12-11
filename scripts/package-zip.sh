#!/usr/bin/env bash
# MediaDesk packaging, Maitian-style: a plain zip with the single binary,
# the one-click installer, and a double-click launcher. No .app bundle,
# no code signing, no Apple certificate, no DMG.
set -euo pipefail

cd "$(dirname "$0")/.."
VERSION="5.2.0"
BUILD_DIR="build"
STAGE="${BUILD_DIR}/MediaDesk"
ZIP_PATH="${BUILD_DIR}/MediaDesk-${VERSION}-mac.zip"

echo "==> building (frontend + go binary)"
make build

echo "==> assembling zip staging dir ${STAGE}"
rm -rf "$STAGE" "$ZIP_PATH"
mkdir -p "$STAGE"
cp mediadesk-go "$STAGE/"
cp scripts/install.sh "$STAGE/"
cp scripts/start-mediadesk.command "$STAGE/"
cp scripts/README.txt "$STAGE/"
chmod +x "$STAGE/mediadesk-go" "$STAGE/install.sh" "$STAGE/start-mediadesk.command"

echo "==> zipping ${ZIP_PATH}"
ditto -c -k --keepParent --norsrc "$STAGE" "$ZIP_PATH"

echo "==> done"
ls -lh "$ZIP_PATH"
echo "Contents:"
unzip -l "$ZIP_PATH" | tail -n 12
echo "Install (recipient): unzip, then ./install.sh  (or double-click start-mediadesk.command)"
