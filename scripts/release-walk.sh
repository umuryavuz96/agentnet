#!/usr/bin/env bash
#   scripts/release-walk.sh <repo dir>   (BUMP=minor for a minor release)
# Dry walk of .github/workflows/release.yml: runs the workflow's own shell steps (extracted from the YAML) against a throwaway clone
# with a local bare repository as "origin". No GitHub, no signing.
set -euo pipefail
SRC=$1 WF=$SRC/.github/workflows/release.yml
W=$(mktemp -d); trap 'rm -rf "$W"' EXIT
step() { ruby -ryaml -e 'wf=YAML.load_file(ARGV[0]); s=wf["jobs"][ARGV[1]]["steps"].find{|x| x["name"]==ARGV[2]}; abort("no step #{ARGV[2]}") unless s; print s["run"]' "$WF" "$1" "$2"; }
run() { # job name dir envs...
  local job=$1 name=$2 dir=$3; shift 3
  echo "--- $job: $name"
  (cd "$dir" && env "$@" bash -eo pipefail -c "$(step "$job" "$name")")
}
git clone -q --bare "$SRC" "$W/origin.git"; git -C "$W/origin.git" update-ref refs/heads/main "$(git -C "$SRC" rev-parse HEAD)"; git -C "$W/origin.git" symbolic-ref HEAD refs/heads/main
git clone -q "$W/origin.git" "$W/build"
git -C "$W/build" fetch -q --tags
OUT=$W/out; : > "$OUT"
export GITHUB_OUTPUT=$OUT GITHUB_REPOSITORY=example/agentnet GITHUB_SHA=$(git -C "$W/build" rev-parse HEAD) RUNNER_TEMP=$W
run build "Version" "$W/build" GH_TOKEN= BUMP="${BUMP:-}"
cat "$OUT"
VERSION=$(sed -n 's/^version=//p' "$OUT") LAST=$(sed -n 's/^last=//p' "$OUT")
run build "Bump, notes and the release commit (not pushed yet)" "$W/build" VERSION="$VERSION" LAST="$LAST"
ls -la "$W/release.bundle" | awk '{print "bundle", $5, "bytes"}'
# publish: a fresh checkout of the triggering commit, the bundle as the downloaded artifact
mkdir -p "$W/release"; mv "$W/release.bundle" "$W/release/"
git clone -q "$W/origin.git" "$W/publish"
git -C "$W/publish" checkout -q main 2>/dev/null || true
step publish "Push the release commit to main and the tag" > "$W/push.sh"
(cd "$W/publish" && VERSION=$VERSION bash -eo pipefail "$W/push.sh")
echo "origin main: $(git -C "$W/origin.git" log -1 --format='%h %s' main)"
echo "origin tag:  $(git -C "$W/origin.git" describe --tags --exact-match "v$VERSION^{commit}" 2>/dev/null) on $(git -C "$W/origin.git" rev-parse --short "v$VERSION^{commit}")"
git -C "$W/origin.git" show "main:docs/releases/$VERSION.md" | head -5
git -C "$W/origin.git" show main:package.json | grep '"version"'
# a second run on the released commit has nothing to release
git -C "$W/build" fetch -q origin main --tags && git -C "$W/build" checkout -q FETCH_HEAD
: > "$OUT"; run build "Version" "$W/build" GH_TOKEN= BUMP=
cat "$OUT"
# a newer merge on main: the older publish must refuse to push
git clone -q "$W/origin.git" "$W/other" && (cd "$W/other" && git -c user.name=t -c user.email=t@example.com commit -q --allow-empty -m "feat: a newer merge" && git push -q origin HEAD:main)
git -C "$W/publish" tag -d "v$VERSION" > /dev/null; git -C "$W/origin.git" tag -d "v$VERSION" > /dev/null
if (cd "$W/publish" && VERSION=$VERSION bash -eo pipefail "$W/push.sh") 2>&1 | tail -1; then :; fi
echo "tag after refused push: $(git -C "$W/origin.git" tag -l "v$VERSION" | wc -l | tr -d ' ') (0 = atomic, nothing went out)"
