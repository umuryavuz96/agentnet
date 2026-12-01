#!/bin/sh
# Build the desktop app and put it into a feed folder that installed apps update from (src/updater.js):
#   AGENTNET_UPDATE_URL=<address of that folder> sh scripts/publish-update.sh <folder> [notes]
# Writes <folder>/agentnet-desktop-<version>-arm64.zip (updates), .dmg (fresh installs) and the two feeds, written
# last: latest-mac.yml (electron-updater) and agentnet-desktop.json (apps still on the app's earlier own updater). The
# version is <major>.<minor>.<build>: the build is the commit count, and always above the one the folder's feed holds.
# The bundled server is the committed HEAD. Nothing else in the folder is touched. The built app is started once first
# (scripts/start-check.js): when it does not reach a healthy start, nothing is written into the folder.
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
# without it the app builds, and then fails when it starts
[ -f node_modules/electron-updater/package.json ] || die "electron-updater is not installed: run npm install --include=dev in desktop/"
# a merge left half done ships git's conflict markers inside the app, which then fails when it starts
[ -z "$(git diff --name-only --diff-filter=U)" ] || die "a merge is not finished: resolve and commit it first"
! git grep -q -E '^(<<<<<<<|>>>>>>>)( |$)' -- .. ':!*.md' || die "conflict markers in the tree: $(git grep -l -E '^(<<<<<<<|>>>>>>>)( |$)' -- .. ':!*.md' | head -3 | tr '\n' ' ')"
node --check src/main.js || die "src/main.js does not parse"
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
# One stable signature for every build: macOS installs an update only if it satisfies the installed app's code
# requirement, and keeps folder and file permissions per signing identity. An ad-hoc build ("-") satisfies neither,
# so without an identity nothing is published. SIGN_ID overrides the first Apple Development identity.
SIGN_ID="${SIGN_ID:-$(security find-identity -v -p codesigning | awk '/Apple Development/ {print $2; exit}')}"
case "$SIGN_ID" in ""|-) die "no signing identity: installed apps would refuse an ad-hoc build" ;; esac
echo "publish-update: signing with $SIGN_ID"
node_modules/.bin/electron-builder --mac dmg --arm64 --publish never -c.directories.output="$BUILT" -c.mac.identity="$SIGN_ID" \
  -c.mac.notarize=false -c.dmg.sign=false \
  -c.extraMetadata.version="$VERSION" -c.extraMetadata.agentnetUpdateUrl="$AGENTNET_UPDATE_URL"

APP=$(ls -d "$BUILT"/mac-arm64/*.app)
ZIP="agentnet-desktop-$VERSION-arm64.zip"
DMG="agentnet-desktop-$VERSION-arm64.dmg"
[ -d "$APP" ] && [ -f "$BUILT/$DMG" ] || die "the build did not make the app and the dmg"
ditto -c -k --sequesterRsrc --keepParent "$APP" "$BUILT/$ZIP"
# an app that crashes on start never reaches its updater, so no later update could repair it
"$BUN" scripts/start-check.js "$APP" || die "$VERSION does not start: nothing was published to $OUT"

# each file gets its real name only when it is whole; the feeds come last, so they never name a half-written file
for f in "$ZIP" "$DMG"; do cp "$BUILT/$f" "$OUT/.$f.part"; mv "$OUT/.$f.part" "$OUT/$f"; done
"$BUN" -e '
  const fs = require("fs"), crypto = require("crypto");
  const [out, version, file, dmg, notes] = process.argv.slice(1);
  const data = fs.readFileSync(`${out}/${file}`);
  const hash = (kind, as) => crypto.createHash(kind).update(data).digest(as);
  const write = (name, value) => {
    fs.writeFileSync(`${out}/.${name}.part`, JSON.stringify(value, null, 2) + "\n");
    fs.renameSync(`${out}/.${name}.part`, `${out}/${name}`);
  };
  const sha512 = hash("sha512", "base64");
  // JSON is YAML too, and no release note can break it
  write("latest-mac.yml", { version, files: [{ url: file, sha512, size: data.length }], path: file, sha512, releaseNotes: notes, releaseDate: new Date().toISOString() });
  write("agentnet-desktop.json", { version, file, sha256: hash("sha256", "hex"), size: data.length, notes, dmg });
' "$OUT" "$VERSION" "$ZIP" "$DMG" "${NOTES:-$(git log -1 --format=%s)}"
rm -rf "$BUILT" # the folder has the files now
echo "publish-update: published $VERSION to $OUT"
cat "$OUT/latest-mac.yml" "$FEED"
