#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
app=apps/desktop/out/CLT-darwin-arm64/CLT.app
dest=apps/landing/public/downloads
name=CLT-macOS-arm64.pkg
version=$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")
test "$version" = "$(node -p 'require("./apps/desktop/package.json").version')"
lipo -verify_arch arm64 "$app/Contents/MacOS/CLT"
minimum=$(plutil -extract LSMinimumSystemVersion raw "$app/Contents/Info.plist")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cat > "$work/requirements.plist" <<PLIST
<plist version="1.0"><dict>
  <key>arch</key><array><string>arm64</string></array>
  <key>os</key><array><string>$minimum</string></array>
</dict></plist>
PLIST
productbuild --product "$work/requirements.plist" --component "$app" /Applications "$work/$name"
pkgutil --expand-full "$work/$name" "$work/check"
payload=$(find "$work/check" -path '*/Payload/CLT.app' -type d -print -quit)
test -n "$payload"
cmp "$app/Contents/Resources/app.asar" "$payload/Contents/Resources/app.asar"
runtime="$payload/Contents/Resources/runtime"
"$runtime/node/bin/node" "$runtime/engine/cli/index.js" --help >/dev/null
mkdir -p "$dest"
mv "$work/$name" "$dest/$name"
cd "$dest"
shasum -a 256 "$name" > "$name.sha256"
echo "CLT $version for Apple silicon, macOS $minimum or later"
cat "$name.sha256"
