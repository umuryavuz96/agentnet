#!/bin/bash
# The runtime seam counter (docs/research/provider-agnostic.md, step 2). The core may not name one provider's process
# or surface. This counts the source files outside src/runtime/ that name `claude` or `tmux` (any case, test files left out)
# and fails when the count is above the number in scripts/verify/runtime-seam.count. The count may only fall:
# after a move that lowers it, run `scripts/verify/runtime-seam.sh --record` and commit the new number.
#
# Second check: a symbol that moved behind the seam has no caller outside src/runtime/ (listed in MOVED below).
# Third check: no file outside src/runtime/ joins the folder name "projects" with a .jsonl name (it builds or scans a transcript path).
# PATH_ALLOWED is empty since move 5: the resume transcript checks live in src/runtime/claudeStart.ts. The list may not grow.
# Fourth check: no file outside src/runtime/ names send-keys. Fifth: nobody imports interrupt from windows.ts (it is gone).
#
# Tenth (move 7, by line since move 8): the agent folders have one path source, src/core/layout.ts. This counts the code lines in non-test
# source files outside src/runtime/ and core/layout.ts that build a path (a join or resolve call on a code line, comment lines left out) with "projects", "sessions" or .claude, and
# fails when the count is above scripts/verify/runtime-seam-paths.count. The broad word grep of the brief (comments too) is printed for the record.
#
#   scripts/verify/runtime-seam.sh            check; exit 1 when the count rose or a moved symbol is used again
#   scripts/verify/runtime-seam.sh --record   write today's count to the count file (refused when it is higher than recorded)
#   scripts/verify/runtime-seam.sh --list     print the files that are counted
set -u
cd "$(dirname "$0")/../.." || exit 2
COUNT_FILE=scripts/verify/runtime-seam.count
# one regex per moved symbol, matched as a whole word in a non-test source file outside src/runtime/. A call on the adapter (`.cmd.argvHead(`, `rt.cmd.x`)
# is the way in, so a word that follows a dot is no use of the moved function. Moved in move 5 (start, stop, resume): the claude command line and the tmux new-session.
MOVED=("loadPrices" "tokOf" "transcriptFor" "inputReady" "resumeArgv" "freshArgv" "keptArgs" "argvHead" "launcherArgs" "startScript" "hasConversation" "ensureConversation" "ensureTranscript" "transcriptSlug" "directorFlags" "setFlag" "launchSettings" "withStatusLine")

PATH_ALLOWED=()

PATHS_FILE=scripts/verify/runtime-seam-paths.count
# the path joins of "projects", "sessions" or .claude on a code line, one row (file:line) per line, so a second join in a file that
# is already counted raises the count (root #19411); --list-paths prints the rows
path_files() { grep -rn -E '"projects"|"sessions"|\.claude' src --include='*.ts' | grep -vE '\.test\.ts:|^src/runtime/|^src/core/layout\.ts:' | grep -vE '^[^:]+:[0-9]+:[[:space:]]*(//|\*|/\*)' | grep -E '(join|resolve)\(' | cut -d: -f1,2 | sort -u; }
words_files() { grep -rlE '"projects"|"sessions"|\.claude' src --include='*.ts' | grep -vE '\.test\.ts$|^src/runtime/|^src/core/layout\.ts$' | sort; }

files() { grep -rliE 'claude|tmux' src --include='*.ts' | grep -vE '\.test\.ts$|^src/runtime/' | sort; }

if [ "${1:-}" = "--list" ]; then files; exit 0; fi
if [ "${1:-}" = "--list-paths" ]; then path_files; exit 0; fi

now=$(files | wc -l | tr -d ' ')
rec=""; [ -f "$COUNT_FILE" ] && rec=$(tr -d ' \n' < "$COUNT_FILE")
status=0

if [ "${1:-}" = "--record" ]; then
  if [ -n "$rec" ] && [ "$now" -gt "$rec" ]; then echo "refused: count $now is above the recorded $rec"; exit 1; fi
  echo "$now" > "$COUNT_FILE"; echo "recorded $now (was ${rec:-none})"
  pnow=$(path_files | wc -l | tr -d ' '); prec=""; [ -f "$PATHS_FILE" ] && prec=$(tr -d ' \n' < "$PATHS_FILE")
  if [ -n "$prec" ] && [ "$pnow" -gt "$prec" ]; then echo "refused: path-join count $pnow is above the recorded $prec"; exit 1; fi
  echo "$pnow" > "$PATHS_FILE"; echo "recorded path-join count $pnow (was ${prec:-none})"; exit 0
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
  hits=$(grep -rlE "(^|[^.A-Za-z0-9_])$sym([^A-Za-z0-9_]|\$)" src --include='*.ts' | grep -vE '\.test\.ts$|^src/runtime/' || true)
  if [ -n "$hits" ]; then echo "FAIL moved symbol $sym is used outside src/runtime:"; echo "$hits" | sed 's/^/  /'; status=1
  else echo "PASS moved symbol $sym: no caller outside src/runtime"; fi
done

paths=$(grep -rlE '"projects"' src --include='*.ts' | grep -vE '\.test\.ts$|^src/runtime/' | xargs grep -lE '\.jsonl' 2>/dev/null | sort || true)
for ok in ${PATH_ALLOWED[@]+"${PATH_ALLOWED[@]}"}; do paths=$(echo "$paths" | grep -vxF "$ok" || true); done
if [ -n "$paths" ]; then echo "FAIL a file outside src/runtime joins \"projects\" with .jsonl (a transcript path):"; echo "$paths" | sed 's/^/  /'; status=1
else echo "PASS no transcript path outside src/runtime (the allow list is empty)"; fi

# The tmux word send-keys is built in src/runtime/terminal.ts only. Typing, interrupting and answering go through the adapter.
keys=$(grep -rlE 'send-keys|sendKeys' src --include='*.ts' | grep -vE '\.test\.ts$|^src/runtime/' || true)
if [ -n "$keys" ]; then echo "FAIL a file outside src/runtime names send-keys:"; echo "$keys" | sed 's/^/  /'; status=1
else echo "PASS no send-keys outside src/runtime"; fi
# windows.ts no longer exports interrupt (it sent the Escape key): nobody imports it from there.
stop=$(grep -rlE 'import \{[^}]*\binterrupt\b[^}]*\} from "(\./|\.\./net/)windows"' src --include='*.ts' | grep -vE '\.test\.ts$|^src/runtime/' || true)
if [ -n "$stop" ]; then echo "FAIL moved symbol interrupt (windows.ts) is imported outside src/runtime:"; echo "$stop" | sed 's/^/  /'; status=1
else echo "PASS moved symbol interrupt: not imported from windows.ts"; fi
# Sixth: the tmux word new-session is built in src/runtime/terminal.ts only (the callers use newSession / newSessionArgs).
# Seventh: no file outside src/runtime builds the --resume flag as a quoted string (the claude command line is src/runtime/claudeStart.ts).
ns=$(grep -rlE 'new-session' src --include='*.ts' | grep -vE '\.test\.ts$|^src/runtime/' || true)
if [ -n "$ns" ]; then echo "FAIL a file outside src/runtime names new-session:"; echo "$ns" | sed 's/^/  /'; status=1
else echo "PASS no new-session outside src/runtime"; fi
rs=$(grep -rlE '"--resume"|`[^`]*--resume ' src --include='*.ts' | grep -vE '\.test\.ts$|^src/runtime/' || true)
if [ -n "$rs" ]; then echo "FAIL a file outside src/runtime builds a --resume flag:"; echo "$rs" | sed 's/^/  /'; status=1
else echo "PASS no --resume flag built outside src/runtime"; fi
# Eighth (move 6): the web reads a model's text from the row's modelInfo (web/src/next/agents/agent.ts modelInfoOf); no file parses a claude- id by hand.
wm=$(grep -rlE 'replace\(/\^claude-' web/src --include='*.ts' --include='*.vue' | grep -vE '\.test\.ts$' || true)
if [ -n "$wm" ]; then echo "FAIL a web file strips claude- from a model id (use modelInfoOf):"; echo "$wm" | sed 's/^/  /'; status=1
else echo "PASS no replace(/^claude- model parser in web/src"; fi
# Ninth (move 6 rework): no web file names a model family (any case; a family word inside a longer word such as stopUsage is no hit). The adapter's catalog (usage feed `catalog`: maker, family, hue slot) and
# the row's modelInfo say which family an id is. The routing page is the one exception: its config keys and its price-tier rows are the
# router's own words (src/net routing config), not the adapter's models.
wf=$(grep -rliE '(^|[^A-Za-z])(opus|sonnet|haiku|fable)' web/src --include='*.ts' --include='*.vue' --include='*.css' | grep -vE '\.test\.ts$|/(pagekit/routing\.ts|pages/Routing\.vue)$' || true)
if [ -n "$wf" ]; then echo "FAIL a web file names a model family (read modelInfoOf / the catalog):"; echo "$wf" | sed 's/^/  /'; status=1
else echo "PASS no model family name in web/src (routing page excepted)"; fi
# Tenth (move 7): the path-join count may only fall.
pnow=$(path_files | wc -l | tr -d ' '); prec=""; [ -f "$PATHS_FILE" ] && prec=$(tr -d ' \n' < "$PATHS_FILE")
if [ -z "$prec" ]; then echo "FAIL no recorded path-join count in $PATHS_FILE"; status=1
elif [ "$pnow" -gt "$prec" ]; then echo "FAIL lines outside src/runtime and core/layout.ts that join a path with projects, sessions or .claude: $pnow, recorded $prec (the count may only fall):"; path_files | sed 's/^/  /'; status=1
elif [ "$pnow" -lt "$prec" ]; then echo "PASS path joins of projects/sessions/.claude outside layout.ts: $pnow, recorded $prec (lower: run --record and commit)"
else echo "PASS path joins of projects/sessions/.claude outside layout.ts: $pnow, recorded $prec"; fi
echo "INFO word grep (comments too) of the same three words: $(words_files | wc -l | tr -d ' ') files"
exit $status
