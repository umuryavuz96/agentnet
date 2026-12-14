#!/usr/bin/env bash
# Back up the volume of each box browser record to $AGENTNET_HOME/backups/browser-volumes/<vol>.tgz plus <vol>.tgz.sha256.
# The volume is mounted read-only. Nothing is deleted. Usage: browser-volume-backup.sh [browser name ...] (default: every box record).
# The image comes from $BOX_IMAGE, else the newest local agentnet-browser-box:* image.
set -euo pipefail
home="${AGENTNET_HOME:-$HOME/.local/share/agentnet}"
out="$home/backups/browser-volumes"
mkdir -p "$out"
image="${BOX_IMAGE:-$(docker image ls --format '{{.Repository}}:{{.Tag}}' | grep '^agentnet-browser-box:' | head -1)}"
[ -n "$image" ] || { echo "no agentnet-browser-box image" >&2; exit 1; }
names=("$@")
if [ ${#names[@]} -eq 0 ]; then
  for f in "$home"/browsers/*/browser.json; do names+=("$(basename "$(dirname "$f")")"); done
fi
for n in "${names[@]}"; do
  vol="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("volume",""))' "$home/browsers/$n/browser.json")"
  [ -n "$vol" ] || { echo "skip $n: no volume"; continue; }
  docker run --rm -v "$vol":/v:ro -v "$out":/b --entrypoint tar "$image" czf "/b/$vol.tgz" -C /v .
  (cd "$out" && shasum -a 256 "$vol.tgz" > "$vol.tgz.sha256")
  ls -l "$out/$vol.tgz" "$out/$vol.tgz.sha256"
  cat "$out/$vol.tgz.sha256"
done
