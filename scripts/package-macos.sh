#!/usr/bin/env bash
# MediaDesk Go macOS packaging: build -> assemble .app (Chrome --app shell,
# binary itself ad-hoc signed) -> verify signature -> DMG.
# No Apple certificate / Developer ID involved (owner decision): the binary
# is ad-hoc self-signed locally ("-" identity, no certificate at all). The
# DMG additionally ships a one-click quarantine remover for recipients,
# since macOS still warns on first launch of downloaded apps.
set -euo pipefail

cd "$(dirname "$0")/.."
APP_NAME="MediaDesk"
BUNDLE_ID="com.mediadesk.desktop"
VERSION="5.2.0"
BUILD_DIR="build"
APP_DIR="${BUILD_DIR}/${APP_NAME}.app"
DMG_PATH="${BUILD_DIR}/${APP_NAME}.dmg"

echo "==> building (frontend + go binary)"
make build

echo "==> assembling ${APP_DIR}"
rm -rf "${APP_DIR}" "${BUILD_DIR}/dmg-stage"
mkdir -p "${APP_DIR}/Contents/MacOS" "${BUILD_DIR}/dmg-stage"
cp mediadesk-go "${APP_DIR}/Contents/MacOS/mediadesk-go"
chmod +x "${APP_DIR}/Contents/MacOS/mediadesk-go"

cat > "${APP_DIR}/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>${APP_NAME}</string>
  <key>CFBundleDisplayName</key><string>${APP_NAME}</string>
  <key>CFBundleIdentifier</key><string>${BUNDLE_ID}</string>
  <key>CFBundleExecutable</key><string>mediadesk-go</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${VERSION}</string>
  <key>CFBundleVersion</key><string>${VERSION}</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSPrincipalClass</key><string>NSApplication</string>
</dict>
</plist>
PLIST
plutil -lint "${APP_DIR}/Contents/Info.plist" >/dev/null

echo "==> ad-hoc signing"
codesign --force --deep --options runtime --timestamp=none \
  --identifier "${BUNDLE_ID}" --sign - "${APP_DIR}"
codesign --verify --deep --strict --verbose=2 "${APP_DIR}"

echo "==> stripping local quarantine attributes (no Apple certificate involved)"
xattr -cr "${APP_DIR}" || true

echo "==> building DMG"
cp -R "${APP_DIR}" "${BUILD_DIR}/dmg-stage/"
cp scripts/fix-quarantine.command "${BUILD_DIR}/dmg-stage/"
cp scripts/README-INSTALL.txt "${BUILD_DIR}/dmg-stage/"
hdiutil create -volname "${APP_NAME}" -srcfolder "${BUILD_DIR}/dmg-stage" \
  -ov -format UDZO "${DMG_PATH}" >/dev/null

echo "==> done"
ls -lh "${DMG_PATH}"
echo "Signature (ad-hoc):"
codesign -dvv "${APP_DIR}" 2>&1 | grep -E "Identifier|Signature|TeamIdentifier" || true
echo "Note: ad-hoc signed, no Apple certificate. Recipients: run fix-quarantine.command once if macOS blocks launch."
