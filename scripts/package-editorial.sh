#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
destination="build/director/MediaDesk-编导工作台"
mkdir -p "$destination"
stage=$(mktemp -d "$destination/.bundle.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
app="$stage/MediaDesk 编导工作台.app"
mkdir -p "$app/Contents/MacOS"
install -m 755 build/director/mediadesk-editorial "$app/Contents/MacOS/mediadesk-editorial"
install -m 755 scripts/start-editorial.command "$app/Contents/MacOS/Editorial"
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
<key>CFBundleName</key><string>MediaDesk 编导工作台</string>
<key>CFBundleDisplayName</key><string>MediaDesk 编导工作台</string>
<key>CFBundleIdentifier</key><string>com.mediadesk.editorial.preview</string>
<key>CFBundleExecutable</key><string>Editorial</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>LSUIElement</key><true/>
</dict>
</plist>
PLIST
plutil -lint "$app/Contents/Info.plist"
codesign --force --sign - "$app/Contents/MacOS/mediadesk-editorial"
codesign --force --sign - "$app"
codesign --verify --strict --deep "$app"
archive="MediaDesk-Editorial-macOS-$(uname -m).zip"
python3 - "$app" "$stage/$archive" <<'PYTHON'
import sys
import zipfile
from pathlib import Path
sys.dont_write_bytecode = True
sys.path.insert(0, "scripts")
from distribute import verify_app

app = Path(sys.argv[1])
with zipfile.ZipFile(sys.argv[2], "w", zipfile.ZIP_DEFLATED) as out:
    for entry in sorted(app.rglob("*")):
        if entry.is_symlink():
            raise ValueError("Unexpected app symlink")
        if entry.is_file():
            out.write(entry, entry.relative_to(app.parent))
verify_app(sys.argv[2])
PYTHON
ditto -x -k "$stage/$archive" "$stage/unpacked"
codesign --verify --deep --strict "$stage/unpacked/MediaDesk 编导工作台.app"
target="$destination/MediaDesk 编导工作台.app"
if [[ -e "$target" ]]; then mv "$target" "$stage/previous.app"; fi
if ! mv "$app" "$target"; then
  if [[ -d "$stage/previous.app" ]]; then mv "$stage/previous.app" "$target"; fi
  exit 1
fi
mv -f "$stage/$archive" "$destination/$archive"
