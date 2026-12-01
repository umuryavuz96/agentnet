#!/usr/bin/env python3
"""agentnet status line (Claude Code statusLine command).

Claude Code gives a status line command the session as JSON on stdin. For claude.ai plans it includes `rate_limits`:
the used percent and reset time of the 5-hour and 7-day windows, after the first reply of a session
(https://code.claude.com/docs/en/statusline). This command writes them to agentnet's usage file, which the server,
the model picker and the usage guard read. It reads no credential and calls no network.

Setup, in ~/.claude/settings.json (see docs/usage.md):
  "statusLine": {"type": "command", "command": "python3 /path/to/agentnet/hooks/agentnet-statusline.py"}
You have a status line already? Give its command as the one argument; it gets the same input and its output is shown:
  "command": "python3 /path/to/agentnet/hooks/agentnet-statusline.py '~/.claude/my-statusline.sh'"

Env: AGENTNET_USAGE_FILE (default $AGENTNET_HOME/data/claude-usage.json; AGENTNET_HOME ~/.local/share/agentnet).
A usage file that is a symlink belongs to another app and is left alone.
Claude Code also runs the command when no reply arrived (permission mode, vim mode, refreshInterval). Those runs repeat
old numbers, so a session writes only when its API time grew since its last write.
"""
import json, os, subprocess, sys, time

HOME = os.path.expanduser(os.environ.get("AGENTNET_HOME") or "~/.local/share/agentnet")
FILE = os.path.expanduser(os.environ.get("AGENTNET_USAGE_FILE") or os.path.join(HOME, "data", "claude-usage.json"))
WINDOWS = (("five_hour", "5h", "Session · 5 h", 5), ("seven_day", "7d", "Week", 168))
SEEN_MAX = 50


def read_windows(data):
    rl = data.get("rate_limits")
    out = []
    for key, _, label, hours in WINDOWS:
        w = rl.get(key) if isinstance(rl, dict) else None
        pct = w.get("used_percentage") if isinstance(w, dict) else None
        if isinstance(pct, (int, float)):
            out.append({"key": key, "label": label, "pct": pct, "resetsAt": w.get("resets_at"), "hours": hours})
    return out


def record(data, windows):
    if not windows or os.path.islink(FILE):
        return
    try:
        with open(FILE) as f:
            seen = dict(json.load(f).get("seen") or {})
    except Exception:
        seen = {}
    session, api = data.get("session_id"), (data.get("cost") or {}).get("total_api_duration_ms")
    if session and api is not None:
        if seen.get(session) == api:
            return
        seen.pop(session, None)
        seen[session] = api
    seen = dict(list(seen.items())[-SEEN_MAX:])
    os.makedirs(os.path.dirname(FILE) or ".", exist_ok=True)
    tmp = f"{FILE}.{os.getpid()}.tmp"
    with open(tmp, "w") as f:
        json.dump({"last": {"fetchedAt": int(time.time()), "windows": windows}, "seen": seen}, f)
    os.replace(tmp, FILE)


def main():
    raw = sys.stdin.buffer.read()
    windows, model = [], ""
    try:
        data = json.loads(raw)
        model = (data.get("model") or {}).get("display_name", "")
        windows = read_windows(data)
        record(data, windows)
    except Exception:
        pass  # recording never breaks the status line
    if len(sys.argv) > 1:
        return subprocess.run(sys.argv[1], shell=True, input=raw).returncode
    short = {key: name for key, name, _, _ in WINDOWS}
    print(" · ".join([p for p in [model, *(f"{short[w['key']]} {w['pct']:.0f}%" for w in windows)] if p]))
    return 0


sys.exit(main())
