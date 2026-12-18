#!/usr/bin/env bash
# Manual release, for when the hosted runners fail (docs/releasing.md). It runs release.yml's own commands on this Mac:
#   scripts/release-manual.sh [bump|x.y.z] [--publish]
# 1. a clean clone of public main in a temp dir; the version step, the bump, notes and release commit + tag
#    (as release.yml: scripts/release-version.mjs, scripts/release-notes.mjs; nothing is pushed yet)
# 2. bun install, desktop packages and tests, then desktop/scripts/release-build.sh: build, sign with the Developer ID
#    Application identity in the login keychain, notarize, staple, codesign + spctl checks. The App Store Connect key
#    comes from ASC_KEY_PATH, ASC_KEY_ID and ASC_ISSUER_ID in ~/.env (read here, never printed).
# 3. checks: the four asset names, latest-mac.yml's version, the dmg's app passes codesign --verify --deep --strict
#    and spctl.
# Without --publish it stops there; nothing leaves this Mac. With --publish (owner's or root's go): push main + tag
#    atomically, GitHub Release as a draft, the files, latest-mac.yml last, un-draft, main back into develop.
set -euo pipefail

REPO=${AGENTNET_PUBLIC_REPO:-umuryavuz96/agentnet}
BUMP="" PUBLISH=0
for a in "$@"; do
  case "$a" in
    --publish) PUBLISH=1 ;;
    -h|--help) sed -n '2,13p' "$0"; exit 0 ;;
    *) BUMP=$a ;;
  esac
done
die() { printf 'release-manual: %s\n' "$*" >&2; exit 1; }
step() { printf '\n== %s\n' "$*"; }
for t in git gh node npm bun jq xcrun codesign spctl security; do command -v "$t" > /dev/null || die "$t is not on PATH"; done
gh auth status > /dev/null 2>&1 || die "gh is not logged in"
security find-identity -v -p codesigning | grep -q "Developer ID Application" || die "no Developer ID Application identity in the keychain"
# bash 3.2 (macOS) cannot `source <(...)`: eval the three lines
set -a; eval "$(grep -E '^ASC_(KEY_PATH|KEY_ID|ISSUER_ID)=' "$HOME/.env")"; set +a
for v in ASC_KEY_PATH ASC_KEY_ID ASC_ISSUER_ID; do [ -n "${!v:-}" ] || die "$v is not in ~/.env"; done
[ -f "$ASC_KEY_PATH" ] || die "ASC_KEY_PATH is not a file"
export APPLE_API_KEY=$ASC_KEY_PATH APPLE_API_KEY_ID=$ASC_KEY_ID APPLE_API_ISSUER=$ASC_ISSUER_ID

W=$(mktemp -d "${TMPDIR:-/tmp}/agentnet-release.XXXXXX")
trap 'rm -rf "$W"' EXIT
export AGENTNET_SWEEP=0

step "clean clone of $REPO main"
git clone -q --branch main "https://github.com/$REPO.git" "$W/src" # the default branch is develop
cd "$W/src"
git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
git fetch -q --tags
if tag=$(git describe --tags --exact-match --match 'v[0-9]*' HEAD 2> /dev/null); then die "HEAD is already $tag, nothing to release"; fi
last=$(git describe --tags --abbrev=0 --match 'v[0-9]*')
if [ -z "$BUMP" ]; then
  text="$(git log --format=%B "$last..HEAD")"
  case "$text" in *"release:major"*) BUMP="major" ;; *"release:minor"*) BUMP="minor" ;; *) BUMP="patch" ;; esac
fi
VERSION=$(node scripts/release-version.mjs next "$BUMP")
git rev-parse -q --verify "refs/tags/v$VERSION" > /dev/null && die "v$VERSION is already a tag"
echo "$last -> v$VERSION ($BUMP) from $(git rev-parse --short HEAD)"

step "bump, notes, release commit and tag (not pushed)"
node scripts/desktop-contract.mjs --check # the last released app on this server, and this app on that server (AGENT-1321)
node scripts/release-version.mjs set "$VERSION"
node scripts/release-version.mjs
node scripts/desktop-contract.mjs --write # this release is the one the next is checked against
node scripts/release-notes.mjs "$VERSION" "$last"
git add -A
git commit -qm "chore(release): $VERSION"
git tag -a "v$VERSION" -m "agentnet $VERSION"
git show --stat --format='%s' HEAD

step "packages and desktop tests"
bun install --frozen-lockfile
( cd desktop && npm ci --include=dev && node node_modules/electron/install.js && bun test ./test/ )

step "build, sign, notarize, staple"
( cd desktop && npm run release -- "../docs/releases/$VERSION.md" )

step "checks"
D=desktop/dist
for f in "agentnet-desktop-$VERSION-arm64.dmg" "agentnet-desktop-$VERSION-arm64.zip" "agentnet-desktop-$VERSION-arm64.zip.blockmap" latest-mac.yml; do
  [ -f "$D/$f" ] || die "missing $D/$f"
done
grep -q "^version: $VERSION" "$D/latest-mac.yml" || die "latest-mac.yml is not version $VERSION"
mnt="$W/mnt"; mkdir -p "$mnt"
hdiutil attach -nobrowse -readonly -mountpoint "$mnt" "$D/agentnet-desktop-$VERSION-arm64.dmg" > /dev/null
app=$(ls -d "$mnt"/*.app)
codesign --verify --deep --strict "$app" && echo "codesign ok"
spctl -a -vv "$app" 2>&1 | tee "$W/spctl.txt"
hdiutil detach "$mnt" > /dev/null
grep -q "source=Notarized Developer ID" "$W/spctl.txt" || die "the app is not notarized"
echo "built v$VERSION in $W/src/$D"

if [ "$PUBLISH" = 0 ]; then
  keep=${AGENTNET_RELEASE_KEEP:-$HOME/projects/agentnet-release-out}
  rm -rf "$keep"; mkdir -p "$keep"; cp "$D"/agentnet-desktop-"$VERSION"-arm64.* "$D/latest-mac.yml" "$keep/"
  trap - EXIT; echo "no --publish: files copied to $keep, nothing pushed"; rm -rf "$W"; exit 0
fi

step "publish"
git push --atomic origin "HEAD:refs/heads/main" "refs/tags/v$VERSION" || die "main moved on since the clone: run again"
git show "v$VERSION:docs/releases/$VERSION.md" > "$W/notes.md"
gh release view "v$VERSION" --repo "$REPO" > /dev/null 2>&1 \
  || gh release create "v$VERSION" --repo "$REPO" --verify-tag --draft --title "agentnet $VERSION" --notes-file "$W/notes.md"
gh release upload "v$VERSION" --repo "$REPO" "$D/agentnet-desktop-$VERSION-arm64.dmg" "$D/agentnet-desktop-$VERSION-arm64.zip" "$D/agentnet-desktop-$VERSION-arm64.zip.blockmap" --clobber
gh release upload "v$VERSION" --repo "$REPO" "$D/latest-mac.yml" --clobber
gh release edit "v$VERSION" --repo "$REPO" --draft=false
gh release view "v$VERSION" --repo "$REPO" --json assets -q '.assets[].name'
if git fetch -q origin develop 2> /dev/null; then
  git checkout -q -B develop origin/develop
  if git merge -q --no-edit "v$VERSION"; then
    git push origin develop || echo "develop moved on: merge main into develop by hand"
  else
    git merge --abort
    echo "main does not merge into develop by itself: merge it by hand"
  fi
fi
