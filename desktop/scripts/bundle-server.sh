#!/bin/sh
# The agentnet server the desktop app carries: scripts/bundle-server.sh [dest] (default build/server, packed into
# <Resources>/server). The app's service runs `<Resources>/server/agentnet serve`, so a Mac needs no agentnet checkout.
#
# Not one `bun build --compile` file: the server reads package.json next to its source, starts `bun run src/...`, and
# needs its scripts, plugin, assets and config on disk. So the bundle is the Bun binary plus those files, taken from the
# committed HEAD of this repository (never the working tree).
set -eu
HERE=$(cd "$(dirname "$0")/.." && pwd)
REPO=$(cd "$HERE/.." && pwd)
DEST=${1:-$HERE/build/server}
BUN=${BUN:-$(command -v bun || echo "$HOME/.bun/bin/bun")}
STAGE="$HERE/build/server-src"

rm -rf "$STAGE" "$DEST"; mkdir -p "$STAGE" "$DEST/runtime" "$DEST/web" "$DEST/node_modules"
git -C "$REPO" archive --format=tar HEAD -o "$STAGE.tar"
tar -xf "$STAGE.tar" -C "$STAGE"; rm -f "$STAGE.tar"
(cd "$STAGE" && "$BUN" install --frozen-lockfile >/dev/null && "$BUN" run web:build >/dev/null)

for f in bin src scripts plugin .claude-plugin hooks config assets arsenal install package.json CHANGELOG.md LICENSE ATTRIBUTION.md; do
  [ -e "$STAGE/$f" ] && cp -R "$STAGE/$f" "$DEST/"
done
find "$DEST/src" "$DEST/plugin" -name '*.test.ts' -delete
cp -R "$STAGE/web/dist" "$DEST/web/"
mkdir -p "$DEST/docs"; cp "$STAGE/docs/CHAT-UI-BLOCKS.md" "$STAGE/docs/CHAT-TEXT-MARKERS.md" "$DEST/docs/" # served by the agentnet_chat_guide tool
"$BUN" "$HERE/scripts/copy-runtime-deps.js" "$STAGE" "$DEST" >/dev/null # every package.json dependency (+ theirs), wasm files included; package.json extraResources names this folder again
cp "$BUN" "$DEST/runtime/bun"

# the CLI the server, its scripts and its hooks call: always with the Bun next to it
cat > "$DEST/bin/agentnet" <<'EOF'
#!/bin/sh
root=$(cd "$(dirname "$0")/.." && pwd)
PATH="$root/runtime:$PATH"; export PATH
exec "$root/runtime/bun" run "$root/src/cli.ts" "$@"
EOF
cat > "$DEST/agentnet" <<'EOF'
#!/bin/sh
exec "$(dirname "$0")/bin/agentnet" "$@"
EOF
chmod 755 "$DEST/agentnet" "$DEST/bin/agentnet" "$DEST/runtime/bun"
rm -rf "$STAGE"
echo "server bundle: $DEST ($(du -sh "$DEST" | cut -f1))"
