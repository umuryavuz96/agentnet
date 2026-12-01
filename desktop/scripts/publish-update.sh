#!/bin/sh
# Build the desktop app and put it into a feed folder that installed apps update from (src/updater.js):
#   AGENTNET_UPDATE_URL=<address of that folder> sh scripts/publish-update.sh <folder> [notes]
# Writes <folder>/agentnet-desktop-<version>-arm64.zip (updates), .dmg (fresh installs) and agentnet-desktop.json (the
# feed, written last). The version is <major>.<minor>.<build>: the build is the commit count, and always above the one
# the folder's feed holds. The bundled server is the committed HEAD. Nothing else in the folder is touched.
set -eu
die() { echo "publish-update: $*" >&2; exit 1; }
[ $# -ge 1 ] || die "usage: publish-update.sh <folder> [notes]"
# the address goes into the app: a build without it would never update again
case "${AGENTNET_UPDATE_URL:-}" in http://?*|https://?*) ;; *) die "set AGENTNET_UPDATE_URL to the http(s) address of the feed folder" ;; esac
mkdir -p "$1"
OUT=$(cd "$1" && pwd)
NOTES=${2:-}
HERE=$(cd "$(dirname "$0")/.." && pwd)
cd "$HERE"
BUN=${BUN:-$(command -v bun || echo "$HOME/.bun/bin/bun")}
FEED="$OUT/agentnet-desktop.json"

COUNT=$(git rev-list --count HEAD)
VERSION=$("$BUN" -e '
  const [feed, count] = process.argv.slice(1);
  const [major, minor] = require("./package.json").version.split(".");
  let last = 0;
  try { last = Number(JSON.parse(require("fs").readFileSync(feed, "utf8")).version.split(".")[2]) || 0; }
  catch (e) { if (e.code !== "ENOENT") throw e; }
  console.log(`${major}.${minor}.${Math.max(Number(count), last + 1)}`);
' "$FEED" "$COUNT")
echo "publish-update: building $VERSION"

sh scripts/bundle-server.sh
# its own output folder: an app may be running from dist/
BUILT=build/publish
rm -rf "$BUILT"
# One stable signature for every build: macOS keeps folder and file permissions per signing identity. Ad-hoc signing
# ("-") makes each build a new app to it, so every update asked for them again. SIGN_ID overrides; no identity = ad-hoc.
SIGN_ID="${SIGN_ID:-$(security find-identity -v -p codesigning | awk '/Apple Development/ {print $2; exit}')}"
[ -n "$SIGN_ID" ] && echo "publish-update: signing with Apple Development $SIGN_ID" || echo "publish-update: no Apple Development identity, signing ad-hoc"
node_modules/.bin/electron-builder --mac dmg --arm64 --publish never -c.directories.output="$BUILT" -c.mac.identity="${SIGN_ID:--}" \
  -c.extraMetadata.version="$VERSION" -c.extraMetadata.agentnetUpdateUrl="$AGENTNET_UPDATE_URL"

APP="$BUILT/mac-arm64/agentnet desktop.app"
ZIP="agentnet-desktop-$VERSION-arm64.zip"
DMG="agentnet-desktop-$VERSION-arm64.dmg"
[ -d "$APP" ] && [ -f "$BUILT/$DMG" ] || die "the build did not make the app and the dmg"
ditto -c -k --sequesterRsrc --keepParent "$APP" "$BUILT/$ZIP"

# each file gets its real name only when it is whole; the feed comes last, so it never names a half-written file
for f in "$ZIP" "$DMG"; do cp "$BUILT/$f" "$OUT/.$f.part"; mv "$OUT/.$f.part" "$OUT/$f"; done
"$BUN" -e '
  const fs = require("fs"), crypto = require("crypto");
  const [out, version, file, dmg, notes] = process.argv.slice(1);
  const data = fs.readFileSync(`${out}/${file}`);
  const feed = { version, file, sha256: crypto.createHash("sha256").update(data).digest("hex"), size: data.length, notes, dmg };
  fs.writeFileSync(`${out}/.agentnet-desktop.json.part`, JSON.stringify(feed, null, 2) + "\n");
  fs.renameSync(`${out}/.agentnet-desktop.json.part`, `${out}/agentnet-desktop.json`);
' "$OUT" "$VERSION" "$ZIP" "$DMG" "${NOTES:-$(git log -1 --format=%s)}"
rm -rf "$BUILT" # the folder has the files now
echo "publish-update: published $VERSION to $OUT"
cat "$FEED"
