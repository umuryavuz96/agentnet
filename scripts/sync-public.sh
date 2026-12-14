#!/usr/bin/env bash
# Brings this (private) repository's main to the public repository, one public commit per private first-parent commit:
#   scripts/sync-public.sh [--push] [--skip-tests] [--from <sha>]
# 1. start after <last>: --from, else the newest "Private-Commit:" trailer on origin/develop of the public clone
#    ($AGENTNET_PUBLIC_DIR, default ~/projects/agentnet-public; cloned once) that main contains
# 2. block when a commit made on the public develop itself is not in main (the copy would revert it); a change is in main
#    when main's history has its blob, or main's tip holds it (its patch reverses cleanly)
# 3. for each commit of <last>..main: copy its tree, minus scripts/release-exclude.txt, deletions included; no public change,
#    no public commit. gitleaks and the private-name grep (scripts/release-private.txt: git-ignored, one regex per line) run on
#    each tree and subject. Subject as in private, trailer "Private-Commit: <sha>", author as the public repo's last (noreply)
# 4. typecheck, tests and web check once, on the last tree
# 5. with --push only: push sync/<date>-<main sha>, open the pull request into develop, wait for its checks, merge commit
# No version, tag or build here: a merge into main releases (.github/workflows/release.yml, docs/releasing.md).
# Without --push nothing leaves this Mac. Every step stops the run at its first failure with one line.
# Only one run at a time: a second run while the first holds the lock prints one line and exits 0.
set -euo pipefail

die() { printf '\nsync: FAILED at %s\n' "$*" >&2; exit 1; }
step() { printf '\n== %s\n' "$*"; }

PUSH=0 TESTS=1 FROM=""
while [ $# -gt 0 ]; do
  case "$1" in
    --push) PUSH=1 ;;
    --skip-tests) TESTS=0 ;;
    --from) [ $# -gt 1 ] || die "arguments: --from needs a sha"; FROM=$2; shift ;;
    -h|--help) sed -n '2,15p' "$0"; exit 0 ;;
    *) die "arguments: unknown $1" ;;
  esac
  shift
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
  if [ "${LOCKED:-0}" = 1 ]; then rm -rf "$LOCK"; fi
}
trap cleanup EXIT

# one run at a time, a hand run and the watcher alike: a lock dir in the git common dir, its pid in "pid"
LOCK=$(git -C "$PRIV" rev-parse --path-format=absolute --git-common-dir)/sync-public.lock
take_lock() {
  local holder="" i
  if ! mkdir "$LOCK" 2> /dev/null; then
    for i in $(seq 20); do # a run that just took the lock may not have written its pid yet
      holder=$(cat "$LOCK/pid" 2> /dev/null || true)
      [ -z "$holder" ] || break
      sleep 0.1
    done
    if [ -n "$holder" ] && kill -0 "$holder" 2> /dev/null; then
      echo "sync: lock held by pid $holder ($LOCK), this run exits"
      exit 0
    fi
    rm -rf "$LOCK" # stale: the holder is gone
    mkdir "$LOCK" 2> /dev/null || { echo "sync: lock taken by another run, this run exits"; exit 0; }
  fi
  echo $$ > "$LOCK/pid"
  LOCKED=1
}
take_lock

step "preflight"
for tool in git node bun gh gitleaks tar perl; do command -v "$tool" > /dev/null || die "preflight: $tool is not on PATH"; done
[ -f "$NAMES" ] || die "preflight: no private-name list at $NAMES (one regex per line, git-ignored)"
git -C "$PRIV" check-ignore -q "$NAMES" || die "preflight: $NAMES is not git-ignored"
node "$PRIV/scripts/release-version.mjs" > /dev/null || die "preflight: the version files differ (node scripts/release-version.mjs)"
[ "$PUSH" = 0 ] || gh auth status > /dev/null 2>&1 || die "preflight: gh is not logged in"
SHA=$(git -C "$PRIV" rev-parse --short main) || die "preflight: no main branch"
BRANCH=sync/$(date +%Y-%m-%d)-$SHA
echo "private main $SHA $(git -C "$PRIV" log -1 --format=%s main)"

step "public clone"
if [ ! -d "$PUB/.git" ]; then
  mkdir -p "$(dirname "$PUB")"
  git clone -q "$REMOTE" "$PUB" || die "public clone: git clone $REMOTE"
  echo "cloned $REMOTE into $PUB"
fi
git -C "$PUB" fetch -q --prune origin || die "public clone: git fetch"
BASE=origin/develop
git -C "$PUB" rev-parse -q --verify "$BASE" > /dev/null || die "public clone: $REPO has no develop branch"

LAST=$FROM
if [ -z "$LAST" ]; then
  while read -r sha; do
    if [ -n "$sha" ] && git -C "$PRIV" merge-base --is-ancestor "$sha" main 2> /dev/null; then LAST=$sha; break; fi
  done < <(git -C "$PUB" log --topo-order --format='%(trailers:key=Private-Commit,valueonly)' "$BASE")
fi
[ -n "$LAST" ] || die "start: no Private-Commit trailer on $BASE, give --from <last synced private sha>"
git -C "$PRIV" merge-base --is-ancestor "$LAST" main 2> /dev/null || die "start: $LAST is not a commit of main"
COMMITS=$(git -C "$PRIV" rev-list --first-parent --reverse "$LAST..main")
if [ -z "$COMMITS" ]; then echo "nothing to sync: main $SHA is already on $BASE"; exit 0; fi
echo "$(printf '%s\n' "$COMMITS" | wc -l | tr -d ' ') private commits after $(git -C "$PRIV" rev-parse --short "$LAST")"
if [ "$PUSH" = 1 ] && git -C "$PUB" for-each-ref --no-merged "$BASE" --format='%(refname)' refs/remotes/origin/sync | grep -q -- "-$SHA\$"; then
  die "branch: a sync branch for main $SHA is already on the public repository and not merged (see its pull request)"
fi

step "public changes"
# a commit made on develop itself (a release, an outside pull request) must be in main, or the copy would revert it;
# a change is in main when main's history has its blob, or main's tip holds it (its patch reverses cleanly)
MAINIDX=""
ANCHOR=$(git -C "$PUB" log --topo-order --no-merges -1 --format=%H --grep='^Private-Commit: ' "$BASE")
[ -n "$ANCHOR" ] || ANCHOR=$(git -C "$PUB" log --topo-order --no-merges -1 --format=%H --grep='^sync: ' "$BASE")
MISSING=""
for c in $(git -C "$PUB" rev-list --no-merges "$BASE" ${ANCHOR:+"^$ANCHOR"}); do
  [ -z "$(git -C "$PUB" log -1 --format='%(trailers:key=Private-Commit,valueonly)' "$c")" ] || continue
  while IFS=$'\t' read -r meta path; do
    read -r _ _ _ blob status <<< "$meta"
    if [ "$status" = D ]; then
      git -C "$PRIV" cat-file -e "main:$path" 2> /dev/null || continue
    else
      [ -z "$(git -C "$PRIV" log -1 --format=%h --full-history -m --find-object="$blob" main -- "$path" 2> /dev/null)" ] || continue
      if [ -z "$MAINIDX" ]; then MAINIDX=$TMP/main.idx; GIT_INDEX_FILE=$MAINIDX git -C "$PRIV" read-tree main; fi
      git -C "$PUB" diff-tree -p --binary --root --no-renames --no-commit-id "$c" -- "$path" > "$TMP/change.patch"
      ! GIT_INDEX_FILE=$MAINIDX git -C "$PRIV" apply --cached --check --reverse "$TMP/change.patch" 2> /dev/null || continue
    fi
    MISSING="$MISSING $path"
  done < <(git -C "$PUB" -c core.quotePath=false diff-tree -r --root --no-renames --no-commit-id --no-abbrev "$c")
done
[ -z "$MISSING" ] || die "public changes: on $BASE and not in main, bring them into main first:$MISSING"
echo "main has every change made on $BASE"

git -C "$PUB" worktree add -q -B "$BRANCH" "$PUBW" "$BASE" || die "public clone: worktree for $BRANCH"
echo "$BRANCH from $BASE $(git -C "$PUBW" rev-parse --short HEAD)"

step "commits (gitleaks and private names on each tree and subject)"
EXCLUDES=()
while IFS= read -r line; do
  case "$line" in ''|'#'*) continue ;; esac
  EXCLUDES+=(":(exclude,glob)$line" ":(exclude,glob)$line/**")
done < "$EXCLUDE"
PATTERNS=$TMP/patterns
grep -vE '^\s*(#|$)' "$NAMES" > "$PATTERNS" || die "private names: no pattern in $NAMES"
# AGENTNET_BACKLOG_REPLACE="old=new;old2=new2": for one run over old commits that still hold a name main no longer has.
# Plain text, case kept, in each staged tree and subject BEFORE the gates. A watcher never sets it.
replace_in() { # folder
  [ -n "${AGENTNET_BACKLOG_REPLACE:-}" ] || return 0
  local pairs pair file
  IFS=';' read -r -a pairs <<< "$AGENTNET_BACKLOG_REPLACE"
  for pair in "${pairs[@]}"; do
    case "$pair" in ?*=*) ;; *) die "replace: AGENTNET_BACKLOG_REPLACE needs old=new pairs, split by ;" ;; esac
    while IFS= read -r -d '' file; do
      FROM_TEXT=${pair%%=*} TO_TEXT=${pair#*=} perl -pi -e 's/\Q$ENV{FROM_TEXT}\E/$ENV{TO_TEXT}/g' "$file" || die "replace: $file"
    done < <(grep -rlIF --null -e "${pair%%=*}" "$1")
  done
}
names() { # folder, what it is: prints the hits and returns 1 on a private name
  if HITS=$(grep -rnIE -f "$PATTERNS" "$1" --exclude=LICENSE); then
    printf '%s\n' "$HITS" | sed "s#^$1/##" | cut -c1-200 >&2
    NAMES_WHY="$(printf '%s\n' "$HITS" | wc -l | tr -d ' ') lines in $2 match $NAMES (above)"; return 1
  fi
  if HITS=$(cd "$1" && find . | sed 's#^\./##' | grep -E -f "$PATTERNS"); then
    printf '%s\n' "$HITS" | cut -c1-200 >&2
    NAMES_WHY="$(printf '%s\n' "$HITS" | wc -l | tr -d ' ') paths in $2 match $NAMES (above)"; return 1
  fi
}
scan() { # folder (a copy: it changes), what it is
  names "$1" "$2" || die "private names: $NAMES_WHY"
  secrets "$1" "$2"
}
secrets() { # folder, what it is
  # one reviewed config and ignore list for every tree: those of the checkout that runs this script, never the copied tree's
  # own (an old tree cannot get a later entry). gitleaks reads .gitleaksignore from the folder it runs in.
  local f config=()
  for f in .gitleaksignore .gitleaks.toml; do [ ! -f "$1/$f" ] || mv "$1/$f" "$1/$f.tree"; done
  [ ! -f "$PRIV/.gitleaksignore" ] || cp "$PRIV/.gitleaksignore" "$1/.gitleaksignore"
  [ ! -f "$PRIV/.gitleaks.toml" ] || config=(--config "$PRIV/.gitleaks.toml")
  (cd "$1" && gitleaks detect --no-git -s . ${config[@]+"${config[@]}"} --redact --no-banner > "$TMP/gitleaks.log" 2>&1) || { cat "$TMP/gitleaks.log" >&2; die "secrets: gitleaks found something in $2 (above)"; }
}
NAME=$(git -C "$PUB" log -1 --format=%an "$BASE") MAIL=$(git -C "$PUB" log -1 --format=%ae "$BASE")
case "$MAIL" in *@users.noreply.github.com) ;; *) die "public commit: the last public author mail is not a noreply address" ;; esac
MADE=0 SUBJECT="" FOLDED="" LAST_C=$(printf '%s\n' "$COMMITS" | tail -1)
for c in $COMMITS; do
  short=$(git -C "$PRIV" rev-parse --short "$c")
  rm -rf "$STAGE" "$TMP/subject"; mkdir -p "$STAGE" "$TMP/subject"
  git -C "$PRIV" archive "$c" -- . "${EXCLUDES[@]}" | tar -x -C "$STAGE" || die "copy: git archive $short"
  replace_in "$STAGE"
  git -C "$PUBW" rm -rqf --ignore-unmatch . || die "public commit: clear the tracked files"
  (cd "$STAGE" && tar -cf - .) | tar -x -C "$PUBW" || die "public commit: copy $short"
  git -C "$PUBW" add -A
  if git -C "$PUBW" diff --cached --quiet; then echo "$short no public change"; continue; fi
  git -C "$PRIV" log -1 --format=%s "$c" > "$TMP/subject/subject.txt"
  replace_in "$TMP/subject"
  scan "$TMP/subject" "the subject of $short"
  # a tree with a private name is never published: its change folds into the next clean commit on this sync
  # branch (private main keeps its history). The last tree must be clean, else the run fails.
  if ! names "$STAGE" "the tree of $short"; then
    [ "$c" != "$LAST_C" ] || die "private names: $NAMES_WHY; it is main's tip, fix main"
    echo "$short folded into the next clean commit: $NAMES_WHY"
    FOLDED="$FOLDED $short"; continue
  fi
  secrets "$STAGE" "the tree of $short"
  SUBJECT=$(cat "$TMP/subject/subject.txt")
  BODY="Private-Commit: $c"
  [ -z "$FOLDED" ] || BODY="Folded:$FOLDED (a private name in their trees)"$'\n'"$BODY"
  FOLDED=""
  git -C "$PUBW" -c user.name="$NAME" -c user.email="$MAIL" commit -q -m "$SUBJECT" -m "$BODY" || die "public commit: $short"
  MADE=$((MADE + 1))
  echo "$short -> $(git -C "$PUBW" rev-parse --short HEAD) $SUBJECT"
done
if [ "$MADE" = 0 ]; then echo "nothing to sync: no public change in these commits"; exit 0; fi
echo "$MADE public commits, no secrets, no private names ($(wc -l < "$PATTERNS" | tr -d ' ') patterns)"

step "change against $BASE"
git -C "$PUBW" diff --stat=160 --no-renames "$BASE" HEAD
echo "deleted files:"
git -C "$PUBW" diff --name-status --no-renames --diff-filter=D "$BASE" HEAD

if [ "$TESTS" = 1 ]; then
  step "checks in the last public tree"
  # RADIUS_AUDIT_URL is unreachable on purpose, as in CI: that audit measures a running app, not this tree
  (cd "$PUBW" && bun install --frozen-lockfile > /dev/null) || die "checks: bun install"
  (cd "$PUBW" && bun run typecheck > /dev/null) || die "checks: typecheck"
  (cd "$PUBW" && env -u AGENTNET_HOME AGENTNET_SWEEP=0 RADIUS_AUDIT_URL=http://127.0.0.1:1 BOX_TESTS=0 bun test --timeout 60000 > "$TMP/test.log" 2>&1) || { grep -a -B 25 -E '^\(fail\)' "$TMP/test.log" | cut -c1-200 >&2; tail -5 "$TMP/test.log" >&2; die "checks: bun test (failing tests above)"; }
  tail -5 "$TMP/test.log"
  (cd "$PUBW" && bun run web:check > /dev/null) || die "checks: web:check"
  echo "typecheck, bun test, web:check pass"
fi

if [ "$PUSH" = 0 ]; then
  step "stop before the push (no --push)"
  echo "with --push: git push origin $BRANCH, gh pr create --base develop --head $BRANCH, wait for the checks, merge commit"
  echo "sync dry run OK: $BRANCH, $MADE commits"
  exit 0
fi

step "push and pull request"
git -C "$PUBW" push -q -u origin "$BRANCH" || die "push: $BRANCH"
URL=$(gh pr create -R "$REPO" --base develop --head "$BRANCH" --title "sync: $SUBJECT" \
  --body "$MADE commits up to private $SHA, copied by scripts/sync-public.sh: gitleaks and private-name scan clean on each commit.") \
  || die "pull request: gh pr create"
echo "$URL"

step "checks on the pull request, then merge"
# the checks appear some seconds after the pull request
for _ in $(seq 30); do
  case "$(gh pr checks "$BRANCH" -R "$REPO" 2>&1 || true)" in *"no checks reported"*) sleep 10 ;; *) break ;; esac
done
gh pr checks "$BRANCH" -R "$REPO" --watch --fail-fast || die "pull request checks: not passed, left open: $URL"
gh pr merge "$BRANCH" -R "$REPO" --merge || die "merge: gh pr merge, left open: $URL"
echo "sync OK: $MADE commits on develop, $URL"
