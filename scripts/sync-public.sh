#!/usr/bin/env bash
# Brings this (private) repository's committed HEAD to the public repository as a pull request into develop:
#   scripts/sync-public.sh [--push] [--skip-tests]
# 1. copy the tracked files, minus scripts/release-exclude.txt, onto develop of the public clone ($AGENTNET_PUBLIC_DIR,
#    default ~/projects/agentnet-public; cloned once), deletions included, on a branch sync/<date>-<private sha>
# 2. gitleaks and the private-name grep (patterns in scripts/release-private.txt: git-ignored, one regex per line)
# 3. typecheck, tests and web check in the public tree, commit as the public repo's last (noreply) author
# 4. with --push only: push the branch and open the pull request into develop
# No version, tag or build here: a merge into main releases (.github/workflows/release.yml, docs/releasing.md).
# Without --push nothing leaves this Mac. Every step stops the run at its first failure with one line.
set -euo pipefail

die() { printf '\nsync: FAILED at %s\n' "$*" >&2; exit 1; }
step() { printf '\n== %s\n' "$*"; }

PUSH=0 TESTS=1
for a in "$@"; do
  case "$a" in
    --push) PUSH=1 ;;
    --skip-tests) TESTS=0 ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    *) die "arguments: unknown $a" ;;
  esac
done

PRIV=$(cd "$(dirname "$0")/.." && pwd)
PUB=${AGENTNET_PUBLIC_DIR:-$HOME/projects/agentnet-public}
NAMES=${AGENTNET_PRIVATE_NAMES:-$PRIV/scripts/release-private.txt}
EXCLUDE=$PRIV/scripts/release-exclude.txt
REPO=$(node -p 'require(process.argv[1]).repository.url.replace(/^git\+/, "").replace(/^https:\/\/github.com\//, "").replace(/\.git$/, "")' "$PRIV/package.json")
REMOTE="https://github.com/$REPO.git"
BRANCH=""
TMP=$(mktemp -d "${TMPDIR:-/tmp}/agentnet-sync.XXXXXX")
STAGE=$TMP/stage PUBW=$TMP/public

cleanup() {
  git -C "$PUB" worktree remove --force "$PUBW" > /dev/null 2>&1 || true
  [ "$PUSH" = 1 ] || git -C "$PUB" branch -q -D "$BRANCH" > /dev/null 2>&1 || true
  rm -rf "$TMP"
}
trap cleanup EXIT

step "preflight"
for tool in git node bun gh gitleaks tar; do command -v "$tool" > /dev/null || die "preflight: $tool is not on PATH"; done
[ -f "$NAMES" ] || die "preflight: no private-name list at $NAMES (one regex per line, git-ignored)"
git -C "$PRIV" check-ignore -q "$NAMES" || die "preflight: $NAMES is not git-ignored"
node "$PRIV/scripts/release-version.mjs" > /dev/null || die "preflight: the version files differ (node scripts/release-version.mjs)"
[ "$PUSH" = 0 ] || gh auth status > /dev/null 2>&1 || die "preflight: gh is not logged in"
SHA=$(git -C "$PRIV" rev-parse --short HEAD)
BRANCH=sync/$(date +%Y-%m-%d)-$SHA
if [ -n "$(git -C "$PRIV" status --porcelain --untracked-files=no)" ]; then echo "note: uncommitted changes are not synced, only HEAD $SHA"; fi
echo "private $(git -C "$PRIV" branch --show-current) $SHA $(git -C "$PRIV" log -1 --format=%s)"

step "public clone"
if [ ! -d "$PUB/.git" ]; then
  mkdir -p "$(dirname "$PUB")"
  git clone -q "$REMOTE" "$PUB" || die "public clone: git clone $REMOTE"
  echo "cloned $REMOTE into $PUB"
fi
git -C "$PUB" fetch -q --prune origin || die "public clone: git fetch"
BASE=origin/develop
git -C "$PUB" rev-parse -q --verify "$BASE" > /dev/null || { BASE=origin/main; echo "note: $REPO has no develop branch yet, the branch starts from main"; }
git -C "$PUB" worktree add -q -B "$BRANCH" "$PUBW" "$BASE" || die "public clone: worktree for $BRANCH"
echo "$BRANCH from $BASE $(git -C "$PUBW" rev-parse --short HEAD)"

step "copy"
EXCLUDES=()
while IFS= read -r line; do
  case "$line" in ''|'#'*) continue ;; esac
  EXCLUDES+=(":(exclude,glob)$line" ":(exclude,glob)$line/**")
done < "$EXCLUDE"
mkdir -p "$STAGE"
git -C "$PRIV" archive HEAD -- . "${EXCLUDES[@]}" | tar -x -C "$STAGE" || die "copy: git archive"
echo "$(find "$STAGE" -type f | wc -l | tr -d ' ') files"

step "secrets and private names"
# from inside the folder: gitleaks reads .gitleaksignore from there
(cd "$STAGE" && gitleaks detect --no-git -s . --redact --no-banner) || die "secrets: gitleaks found something (above)"
if HITS=$(grep -rnIE -f <(grep -vE '^\s*(#|$)' "$NAMES") "$STAGE" --exclude=LICENSE); then
  printf '%s\n' "$HITS" | sed "s#^$STAGE/##" | cut -c1-200 >&2
  die "private names: $(printf '%s\n' "$HITS" | wc -l | tr -d ' ') lines match $NAMES (above)"
fi
echo "no private names ($(grep -cvE '^\s*(#|$)' "$NAMES") patterns)"

step "public commit"
git -C "$PUBW" rm -rq --ignore-unmatch . || die "public commit: clear the tracked files"
(cd "$STAGE" && tar -cf - .) | tar -x -C "$PUBW" || die "public commit: copy"
git -C "$PUBW" add -A
if git -C "$PUBW" diff --cached --quiet; then echo "nothing to sync: $BASE already has this tree"; exit 0; fi
git -C "$PUBW" diff --cached --stat | tail -1
if [ "$TESTS" = 1 ]; then
  step "checks in the public tree"
  (cd "$PUBW" && bun install --frozen-lockfile > /dev/null) || die "checks: bun install"
  (cd "$PUBW" && bun run typecheck > /dev/null) || die "checks: typecheck"
  (cd "$PUBW" && env -u AGENTNET_HOME AGENTNET_SWEEP=0 bun test > "$TMP/test.log" 2>&1) || { grep -E '^\(fail\)' "$TMP/test.log" | cut -c1-200 >&2; tail -5 "$TMP/test.log" >&2; die "checks: bun test (failing tests above)"; }
  tail -5 "$TMP/test.log"
  (cd "$PUBW" && bun run web:check > /dev/null) || die "checks: web:check"
  echo "typecheck, bun test, web:check pass"
fi
NAME=$(git -C "$PUB" log -1 --format=%an "$BASE") MAIL=$(git -C "$PUB" log -1 --format=%ae "$BASE")
case "$MAIL" in *@users.noreply.github.com) ;; *) die "public commit: the last public author mail is not a noreply address" ;; esac
SUBJECT=$(git -C "$PRIV" log -1 --format=%s)
git -C "$PUBW" -c user.name="$NAME" -c user.email="$MAIL" commit -q -m "sync: $SUBJECT" || die "public commit"
echo "public commit $(git -C "$PUBW" rev-parse --short HEAD) on $BRANCH, author noreply"

if [ "$PUSH" = 0 ]; then
  step "stop before the push (no --push)"
  echo "with --push: git push origin $BRANCH, then gh pr create --base ${BASE#origin/} --head $BRANCH"
  echo "sync dry run OK: $BRANCH"
  exit 0
fi

step "push and pull request"
git -C "$PUBW" push -q -u origin "$BRANCH" || die "push: $BRANCH"
gh pr create -R "$REPO" --base "${BASE#origin/}" --head "$BRANCH" --title "sync: $SUBJECT" \
  --body "Private HEAD $SHA, copied by scripts/sync-public.sh: gitleaks and private-name scan clean, tests pass in the public tree." \
  || die "pull request: gh pr create"
