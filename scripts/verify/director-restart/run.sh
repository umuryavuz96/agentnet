#!/bin/bash
# End-to-end test of the director restart on a scratch home: own HOME, AGENTNET_HOME, port, tmux socket prefix, real tmux and
# the stand-in `claude` of this folder (it says hello like the plugin). Never touches the live director.
#   run.sh [port]      prints timestamped steps and the pane text; exit 0 only when the new session says hello alone
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"; REPO="$(cd "$HERE/../../.." && pwd)"
PORT="${1:-3417}"; T="$(mktemp -d /tmp/dr-e2e-XXXXXX)"; mkdir -p "$T/home" "$T/data" "$T/log" "$T/bin"
cp "$HERE/claude" "$T/bin/claude"
BUN="$(command -v bun)"; TMUXBIN=/opt/homebrew/bin/tmux
ts() { date -u +%H:%M:%S; }
say() { printf '%s %s\n' "$(ts)" "$*"; }
export DR_REPO="$REPO" HOME="$T/home" AGENTNET_HOME="$T/data" AGENTNET_PORT="$PORT" AGENTNET_TMUX_SOCKET_PREFIX=scratch-dr- TMUX_TMPDIR="$T" \
  AGENTNET_AUTH_CHECK=0 AGENTNET_RESTART_STANDING=0 DR_LOG="$T/log" AGENTNET_DESKTOP_SERVICE_LABEL=dev.agentnet.dr.test
unset TMUX TMUX_PANE AGENTNET_TOKEN_FILE AGENTNET_URL AGENTNET_AGENT AGENTNET_BOSS AGENTNET_JOB AGENTNET_MOD AGENTNET_BIN AGENTNET_ROOT_TOKEN_FILE AGENTNET_SESSION
export PATH="$T/bin:/opt/homebrew/bin:$(dirname "$BUN"):/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"
URL="http://127.0.0.1:$PORT"; API="$URL/api/v1"; last=""
auth() { printf 'Authorization: Bearer %s' "$(cat "$T/data/run/root.token")"; }
cleanup() { [ -n "${SPID:-}" ] && kill "$SPID" 2>/dev/null; for s in $("$TMUXBIN" -L scratch-dr-root list-sessions -F '#{session_name}' 2>/dev/null); do "$TMUXBIN" -L scratch-dr-root kill-session -t "=$s" 2>/dev/null; done; "$TMUXBIN" -L scratch-dr-root kill-server 2>/dev/null; }
trap cleanup EXIT
say "scratch home $T port $PORT"
(cd "$REPO" && exec "$BUN" run src/server.ts) > "$T/log/server.log" 2>&1 & SPID=$!
for i in $(seq 1 60); do curl -s -m 2 -o /dev/null "$URL/" && break; sleep 0.5; done
say "server up (pid $SPID)"
pane() { "$TMUXBIN" -L scratch-dr-root capture-pane -p -S -40 -t "=agentnet-root:" 2>&1 | sed 's/^/    | /'; }
hellos() { local n; n=$(grep -c ' hello http=' "$T/log/claude-argv.log" 2>/dev/null); echo "${n:-0}"; }
wait_hello() { local n="$1" lim="$2"; for i in $(seq 1 "$lim"); do [ "$(hellos)" -ge "$n" ] && { say "hello #$n logged by the stand-in"; return 0; }; sleep 1; done; say "NO hello #$n within ${lim}s"; return 1; }
if [ -n "${DR_LAUNCHER:-}" ]; then # the owner's way: a launcher file named in config/director.json; it starts claude with a development channel
  mkdir -p "$T/data/config"; cp "$HERE/launcher.sh" "$T/launcher.sh"; chmod +x "$T/launcher.sh"; printf '{"launcher": "%s"}\n' "$T/launcher.sh" > "$T/data/config/director.json"
fi
say "POST director/start"; curl -s -m 20 -H "$(auth)" -X POST "$API/agent-director/start" -H 'content-type: application/json' -d '{}' ; echo
wait_hello 1 40 || { pane; echo "--- argv log"; cat "$T/log/claude-argv.log"; echo "--- server log tail"; tail -20 "$T/log/server.log"; exit 1; }
say "first director connected; pane:"; pane
say "agent row after first hello:"; curl -s -H "$(auth)" "$API/agent-director" | "$BUN" -e 'const j=JSON.parse(await Bun.stdin.text());console.log("   root="+j.root,"launch="+j.launch?.state,"session="+j.session)'
if [ -n "${DR_DEBUG:-}" ]; then P=$(pgrep -f "$T/bin/claude" | head -1); say "debug: readProc($P)"; ps eww -p "$P" | tr " " "\n" | grep -E "^(DR_LOG|AGENTNET_[A-Z_]*|PATH)=" | cut -c1-80; fi
# the restart: ask nothing of the old director, so the handoff wait is 90 s unless it writes the file. The stand-in never writes it.
say "POST director/restart (call)"; curl -s -m 20 -H "$(auth)" -w ' http=%{http_code}\n' -X POST "$API/agent-director/restart" -H 'content-type: application/json' -d '{}'
T0=$(date +%s)
for i in $(seq 1 200); do
  st="$(curl -s -H "$(auth)" "$API/agent-director" | "$BUN" -e 'const j=JSON.parse(await Bun.stdin.text());console.log((j.restart?.state)+" launch="+(j.launch?.state)+" root="+j.root)')"
  [ "$st" != "$last" ] && { say "restart state: $st"; last="$st"; }
  [ "$(hellos)" -ge 2 ] && break
  [ $(( $(date +%s) - T0 )) -gt "${DR_WAIT:-150}" ] && break
  sleep 1
done
say "pane after restart:"; pane
echo "--- stand-in log"; cat "$T/log/claude-argv.log"
echo "--- server log (restart lines)"; grep -i "restart\|director\|launch" "$T/log/server.log" | tail -15
if [ "$(hellos)" -ge 2 ]; then say "PASS: the new director said hello alone"; exit 0; else say "FAIL: no hello from the new director"; exit 1; fi
