#!/bin/bash
# The runtime seam counter (docs/research/provider-agnostic.md, step 2). The core may not name one provider's process
# or surface. This counts the source files outside src/runtime/ that name `claude` or `tmux` (any case, test files left out)
# and fails when the count is above the number in scripts/verify/runtime-seam.count. The count may only fall:
# after a move that lowers it, run `scripts/verify/runtime-seam.sh --record` and commit the new number.
#
# Second check: a symbol that moved behind the seam has no caller outside src/runtime/ (listed in MOVED below).
# Third check: no file outside src/runtime/ joins the folder name "projects" with a .jsonl name (it builds or scans a transcript path).
# The two files in PATH_ALLOWED hold resume code that moves in the next step; the list may only shrink.
# Fourth check: no file outside src/runtime/ names send-keys. Fifth: nobody imports interrupt from windows.ts (it is gone).
#
#   scripts/verify/runtime-seam.sh            check; exit 1 when the count rose or a moved symbol is used again
#   scripts/verify/runtime-seam.sh --record   write today's count to the count file (refused when it is higher than recorded)
#   scripts/verify/runtime-seam.sh --list     print the files that are counted
set -u
cd "$(dirname "$0")/../.." || exit 2
COUNT_FILE=scripts/verify/runtime-seam.count
# one regex per moved symbol, matched as a whole word in a non-test source file outside src/runtime/
MOVED=("loadPrices" "tokOf" "transcriptFor" "inputReady")

PATH_ALLOWED=("src/net/director.ts" "src/net/agentRestart.ts")

files() { grep -rliE 'claude|tmux' src --include='*.ts' | grep -vE '\.test\.ts$|^src/runtime/' | sort; }

if [ "${1:-}" = "--list" ]; then files; exit 0; fi

now=$(files | wc -l | tr -d ' ')
rec=""; [ -f "$COUNT_FILE" ] && rec=$(tr -d ' \n' < "$COUNT_FILE")
status=0

if [ "${1:-}" = "--record" ]; then
  if [ -n "$rec" ] && [ "$now" -gt "$rec" ]; then echo "refused: count $now is above the recorded $rec"; exit 1; fi
  echo "$now" > "$COUNT_FILE"; echo "recorded $now (was ${rec:-none})"; exit 0
fi

if [ -z "$rec" ]; then echo "FAIL no recorded count in $COUNT_FILE"; exit 1; fi
if [ "$now" -gt "$rec" ]; then
  echo "FAIL files naming claude/tmux outside src/runtime: $now, recorded $rec (the count may only fall)"; status=1
elif [ "$now" -lt "$rec" ]; then
  echo "PASS files naming claude/tmux outside src/runtime: $now, recorded $rec (lower: run --record and commit)"
else
  echo "PASS files naming claude/tmux outside src/runtime: $now, recorded $rec"
fi

for sym in "${MOVED[@]}"; do
  hits=$(grep -rlwE "$sym" src --include='*.ts' | grep -vE '\.test\.ts$|^src/runtime/' || true)
  if [ -n "$hits" ]; then echo "FAIL moved symbol $sym is used outside src/runtime:"; echo "$hits" | sed 's/^/  /'; status=1
  else echo "PASS moved symbol $sym: no caller outside src/runtime"; fi
done

paths=$(grep -rlE '"projects"' src --include='*.ts' | grep -vE '\.test\.ts$|^src/runtime/' | xargs grep -lE '\.jsonl' 2>/dev/null | sort || true)
for ok in "${PATH_ALLOWED[@]}"; do paths=$(echo "$paths" | grep -vxF "$ok" || true); done
if [ -n "$paths" ]; then echo "FAIL a file outside src/runtime joins \"projects\" with .jsonl (a transcript path):"; echo "$paths" | sed 's/^/  /'; status=1
else echo "PASS no transcript path outside src/runtime (allowed until the resume move: ${PATH_ALLOWED[*]})"; fi

# The tmux word send-keys is built in src/runtime/terminal.ts only. Typing, interrupting and answering go through the adapter.
keys=$(grep -rlE 'send-keys|sendKeys' src --include='*.ts' | grep -vE '\.test\.ts$|^src/runtime/' || true)
if [ -n "$keys" ]; then echo "FAIL a file outside src/runtime names send-keys:"; echo "$keys" | sed 's/^/  /'; status=1
else echo "PASS no send-keys outside src/runtime"; fi
# windows.ts no longer exports interrupt (it sent the Escape key): nobody imports it from there.
stop=$(grep -rlE 'import \{[^}]*\binterrupt\b[^}]*\} from "(\./|\.\./net/)windows"' src --include='*.ts' | grep -vE '\.test\.ts$|^src/runtime/' || true)
if [ -n "$stop" ]; then echo "FAIL moved symbol interrupt (windows.ts) is imported outside src/runtime:"; echo "$stop" | sed 's/^/  /'; status=1
else echo "PASS moved symbol interrupt: not imported from windows.ts"; fi
exit $status
