#!/bin/zsh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
APP_NAME="Gemini Tools.app"
OUT_APP="${ROOT}/${APP_NAME}"
BUNDLE_ID="${GEMINI_TOOLS_BUNDLE_ID:-com.geminitools.app}"
APP_VERSION="1.2.0"
WORK_TMP="$(mktemp -d "${TMPDIR:-/tmp}/gemini-tools-build.XXXXXX")"
ICONSET_DIR="${WORK_TMP}/AppIcon.iconset"
ICON_PNG="${WORK_TMP}/icon_1024.png"
trap 'rm -rf "$WORK_TMP"' EXIT

echo "1. Generating custom macOS app icon..."
mkdir -p "$ICONSET_DIR"
swift "${ROOT}/macos/make_icon.swift" "$ICON_PNG"

for sz in 16 32 128 256 512; do
  sips -z $sz $sz "$ICON_PNG" --out "${ICONSET_DIR}/icon_${sz}x${sz}.png" >/dev/null
  sz2=$((sz * 2))
  sips -z $sz2 $sz2 "$ICON_PNG" --out "${ICONSET_DIR}/icon_${sz}x${sz}@2x.png" >/dev/null
done

echo "2. Assembling ${APP_NAME} bundle..."
rm -rf "$OUT_APP"
mkdir -p "$OUT_APP/Contents/MacOS" "$OUT_APP/Contents/Resources/workbench/public"

iconutil -c icns "$ICONSET_DIR" -o "$OUT_APP/Contents/Resources/AppIcon.icns"

echo "3. Compiling native Swift Cocoa + WKWebView binary..."
swiftc -O -swift-version 5 \
  -framework AppKit \
  -framework WebKit \
  "${ROOT}/macos/main.swift" \
  -o "${OUT_APP}/Contents/MacOS/GeminiTools"

echo "4. Bundling self-contained Node server, offline pixel fonts & arcade assets..."
cp "${ROOT}/server.mjs" "${OUT_APP}/Contents/Resources/workbench/server.mjs"
cp -R "${ROOT}/public/"* "${OUT_APP}/Contents/Resources/workbench/public/"

cat > "${OUT_APP}/Contents/Info.plist" << EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key>
  <string>Gemini Tools</string>
  <key>CFBundleDisplayName</key>
  <string>Gemini Tools</string>
  <key>CFBundleIdentifier</key>
  <string>${BUNDLE_ID}</string>
  <key>CFBundleVersion</key>
  <string>${APP_VERSION}</string>
  <key>CFBundleShortVersionString</key>
  <string>${APP_VERSION}</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleExecutable</key>
  <string>GeminiTools</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsLocalNetworking</key>
    <true/>
  </dict>
</dict>
</plist>
EOF

echo "5. Signing bundle (ad-hoc)..."
codesign --force --deep --sign - "$OUT_APP"
codesign --verify --deep --strict "$OUT_APP"

ARCH="$(uname -m)"
for arg in "$@"; do
  if [[ "$arg" == "--install" ]]; then
    echo "6. Installing to /Applications/${APP_NAME}..."
    rm -rf "/Applications/${APP_NAME}"
    cp -R "$OUT_APP" "/Applications/${APP_NAME}"
    echo "Installed: /Applications/${APP_NAME}"
  elif [[ "$arg" == "--dmg" ]]; then
    DIST_DIR="${ROOT}/dist"
    mkdir -p "$DIST_DIR"
    DMG_STAGE="${WORK_TMP}/dmg_stage"
    mkdir -p "$DMG_STAGE"
    cp -R "$OUT_APP" "${DMG_STAGE}/${APP_NAME}"
    ln -s /Applications "${DMG_STAGE}/Applications"

    DMG_NAME="Gemini-Tools-v${APP_VERSION}-macOS-${ARCH}.dmg"
    ZIP_NAME="Gemini-Tools-v${APP_VERSION}-macOS-${ARCH}.zip"
    DMG_OUT="${DIST_DIR}/${DMG_NAME}"
    ZIP_OUT="${DIST_DIR}/${ZIP_NAME}"
    rm -f "$DMG_OUT" "$ZIP_OUT"

    echo "7. Packaging clean DMG (${DMG_NAME}) & ZIP (${ZIP_NAME})..."
    hdiutil create \
      -volname "Gemini Tools v${APP_VERSION}" \
      -srcfolder "$DMG_STAGE" \
      -ov -format UDZO \
      "$DMG_OUT" >/dev/null
    ditto -c -k --sequesterRsrc --keepParent "$OUT_APP" "$ZIP_OUT"
    (cd "$DIST_DIR" && shasum -a 256 "$DMG_NAME" "$ZIP_NAME" > SHA256SUMS.txt)
    echo "Packaged: ${DMG_OUT}"
    echo "Packaged: ${ZIP_OUT}"
  fi
done

echo "Build complete: ${OUT_APP}"
