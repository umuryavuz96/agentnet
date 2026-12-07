#!/bin/sh
# The release build: signed with a Developer ID Application identity, notarized and stapled, for the GitHub Release.
#   sh scripts/release-build.sh [release notes file]
# Needs APPLE_API_KEY (path of the .p8 key), APPLE_API_KEY_ID and APPLE_API_ISSUER, and the identity in a keychain.
# Writes dist/agentnet-desktop-<version>-arm64.dmg, .zip, .zip.blockmap and dist/latest-mac.yml. The version is the one
# in package.json, which is the repository's. The bundled server is the committed HEAD.
set -eu
die() { echo "release-build: $*" >&2; exit 1; }
# without them electron-builder only warns and ships an app that macOS blocks
for v in APPLE_API_KEY APPLE_API_KEY_ID APPLE_API_ISSUER; do eval "[ -n \"\${$v:-}\" ]" || die "$v is not set"; done
NOTES=${1:-}
if [ -n "$NOTES" ]; then NOTES=$(cd "$(dirname "$NOTES")" && pwd)/$(basename "$NOTES"); [ -f "$NOTES" ] || die "no release notes file $NOTES"; fi
cd "$(dirname "$0")/.."
VERSION=$(node -p 'require("./package.json").version')
[ "$VERSION" = "$(node -p 'require("../package.json").version')" ] || die "desktop/package.json is not at the repository's version"

rm -rf dist
sh scripts/bundle-server.sh
# forceCodeSigning: no identity is an error, never an unsigned release
node_modules/.bin/electron-builder --mac --arm64 --publish never -c.forceCodeSigning=true ${NOTES:+"-c.releaseInfo.releaseNotesFile=$NOTES"}

APP="dist/mac-arm64/agentnet desktop.app"
# the packed app, not build/server: electron-builder decides what arrives
bun scripts/bundle-smoke.js "$APP"
DMG="dist/agentnet-desktop-$VERSION-arm64.dmg"
# electron-builder notarizes and staples the app; the disk image needs its own ticket
xcrun notarytool submit "$DMG" --key "$APPLE_API_KEY" --key-id "$APPLE_API_KEY_ID" --issuer "$APPLE_API_ISSUER" --wait
xcrun stapler staple "$DMG"

xcrun stapler validate "$APP"
xcrun stapler validate "$DMG"
codesign --verify --deep --strict "$APP"
# spctl exits 0 for any accepted source: the release must be a notarized one
for check in "-t exec|$APP" "-t install|$DMG"; do
  out=$(spctl -a -vvv ${check%%|*} "${check#*|}" 2>&1) || die "$out"
  echo "$out"
  echo "$out" | grep -q "source=Notarized Developer ID" || die "${check#*|} is not notarized"
done
for f in "$DMG" "dist/agentnet-desktop-$VERSION-arm64.zip" "dist/agentnet-desktop-$VERSION-arm64.zip.blockmap" dist/latest-mac.yml; do
  [ -f "$f" ] || die "the build did not make $f"
done
