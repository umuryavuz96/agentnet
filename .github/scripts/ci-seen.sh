#!/usr/bin/env bash
# Prints "1" when a successful ci run already tested the same git tree as $1 (same code, any commit), else "0".
# A merge commit makes a new sha with an old tree, so the sha alone never matched. Looks at the last 30 passed runs.
# Overrides for a dry run without GitHub: PASSED_SHAS_CMD (prints shas) and TREE_OF_CMD (a command taking a sha, printing its tree).
set -euo pipefail
sha=${1:?sha}
repo=${GITHUB_REPOSITORY:-}
passed_shas() { if [ -n "${PASSED_SHAS_CMD:-}" ]; then eval "$PASSED_SHAS_CMD"; else gh api "repos/$repo/actions/workflows/ci.yml/runs?status=success&per_page=30" -q '.workflow_runs[].head_sha'; fi; }
tree_of() { if [ -n "${TREE_OF_CMD:-}" ]; then eval "$TREE_OF_CMD $1"; else gh api "repos/$repo/git/commits/$1" -q .tree.sha; fi; }
mine=$(tree_of "$sha" 2>/dev/null || true)
[ -n "$mine" ] || { echo 0; exit 0; }
for s in $(passed_shas 2>/dev/null | sort -u); do
  [ "$(tree_of "$s" 2>/dev/null || true)" = "$mine" ] && { echo 1; exit 0; }
done
echo 0
