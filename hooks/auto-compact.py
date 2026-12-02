#!/usr/bin/env python3
"""agentnet auto compact (Claude Code Stop).

After each turn, reads how big the conversation's context is (input + cache read + cache write tokens of the last
model call in the transcript). Above the threshold it shows a short notice, then, a few seconds later (the turn has
ended by then, so Claude Code takes it as a fresh command), types "/compact <keep-list>" into this session's own tmux
pane ($TMUX_PANE). Outside tmux it does nothing. At most once per session every 20 minutes, so a failed compact
cannot loop. Fail open: any problem prints nothing and exits 0.

Env:
  AGENTNET_COMPACT_AT     token threshold, default 300000
  AGENTNET_COMPACT_DELAY  seconds between the notice and the keys, default 6
  AGENTNET_COMPACT_KEEP   text after /compact, default: the keep-list below
  AGENTNET_TMUX           tmux executable, default `tmux` from PATH
State: $AGENTNET_HOME/state/auto-compact/<session>
"""
import json, os, re, shutil, subprocess, sys, time

HOME = os.path.expanduser(os.environ.get("AGENTNET_HOME") or "~/.local/share/agentnet")
GAP_S = 1200
KEEP = ("Keep: open tasks and their next steps, running background agents, decisions made, pending questions to the "
        "owner, files changed. Drop finished work details, logs and screenshots.")


def context_tokens(path):
    """Usage of the last model call, from the last ~256 KB of the transcript."""
    with open(path, "rb") as f:
        f.seek(0, 2)
        f.seek(max(0, f.tell() - 262144))
        tail = f.read().decode("utf8", "replace").splitlines()
    last = 0
    for l in tail:
        try:
            m = json.loads(l).get("message")
        except Exception:
            continue
        u = m.get("usage") if isinstance(m, dict) else None
        if isinstance(u, dict):
            last = sum(int(u.get(k) or 0) for k in ("input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"))
    return last


def due(sid, now=None):
    """True (and the stamp is written) when this session has not compacted in the last GAP_S seconds."""
    now = now or time.time()
    stamp = os.path.join(HOME, "state", "auto-compact", sid or "none")
    try:
        if now - os.path.getmtime(stamp) < GAP_S:
            return False
    except OSError:
        pass
    os.makedirs(os.path.dirname(stamp), exist_ok=True)
    with open(stamp, "w") as f:
        f.write(str(int(now)))
    return True


def main():
    pane = os.environ.get("TMUX_PANE") or ""
    if not pane:
        return
    tmux = os.environ.get("AGENTNET_TMUX") or shutil.which("tmux")
    if not tmux:
        return
    d = json.load(sys.stdin)
    t, sid = d.get("transcript_path") or "", re.sub(r"[^A-Za-z0-9_-]", "", str(d.get("session_id") or ""))[:80]
    if not t or not os.path.isfile(t):
        return
    try:
        limit = int(os.environ.get("AGENTNET_COMPACT_AT") or 300000)
    except ValueError:
        limit = 300000
    try:
        delay = float(os.environ.get("AGENTNET_COMPACT_DELAY") or 6)
    except ValueError:
        delay = 6
    n = context_tokens(t)
    if n < limit or not due(sid):
        return
    keep = os.environ.get("AGENTNET_COMPACT_KEEP") or KEEP
    print(json.dumps({"systemMessage": f"Context is at {n // 1000}k tokens (limit {limit // 1000}k): compacting this session in {int(delay)} s. Open tasks, running agents and decisions are kept."}), flush=True)
    script = 'sleep "$1"; "$2" send-keys -t "$3" -l "$4"; sleep 1; "$2" send-keys -t "$3" Enter'
    subprocess.Popen(["sh", "-c", script, "sh", str(delay), tmux, pane, "/compact " + keep],
                     stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)


try:
    main()
except BaseException:
    pass
sys.exit(0)
