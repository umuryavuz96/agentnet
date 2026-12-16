#!/usr/bin/env python3
"""agentnet usage guard (Claude Code PreToolUse).

Blocks heavy work when a Claude usage window (5-hour or weekly) is at or above a limit, so the last part of the
window stays free for chat and quick checks. Heavy work = spawning agents or workflows, any tool call made by a
sub-agent, and long builds, installs or training runs in Bash. Everything else passes.

Usage data (the fresher of the two, ignored when older than AGENTNET_USAGE_MAX_AGE_H hours):
  1. agentnet's usage file: $AGENTNET_USAGE_FILE or $AGENTNET_HOME/data/claude-usage.json
     ({"last": {"fetchedAt": <s>, "windows": [{"key": "five_hour"|"seven_day", "pct": <0-100>, "resetsAt": <s>}]}})
  2. a status line snapshot: $AGENTNET_USAGE_SNAPSHOT or ~/.claude/hooks/state/usage.json
     ({"ts": <s>, "windows": {"five_hour": {"used": <0-100>, "resets_at": <s>}}})
An agent of agentnet ($AGENTNET_AGENT) counts only the account it runs on (its row in $AGENTNET_HOME/data/agentnet.db):
a second Claude account reads claude-usage-<account>.json beside the file of 1, and an agent of another provider passes,
because these windows are not its own (agentnet's router meets that provider's stop line when an agent starts).
No data, stale data or any error: the call passes (fail open).

Stop line per window (five_hour, seven_day), first match wins:
  1. a temporary override, $AGENTNET_USAGE_LIMIT_FILE or ~/.claude/hooks/state/usage-limit.json
     ({"limit": <50-99>, "until": <epoch s>, "why": "..."}), for both windows until "until" passes
  2. AGENTNET_USAGE_LIMIT, one percent for both windows
  3. agentnet's routing config usage.modes.reserve.<window> ($AGENTNET_ROUTING_FILE, $MODEL_ROUTING_FILE or
     $AGENTNET_HOME/config/model-routing.json); an old single reserve.min_pct counts for both windows
  4. 95 for each window
Each line is clamped to 50-99.

Env:
  AGENTNET_USAGE_MAX_AGE_H ignore older snapshots, default 3
  AGENTNET_USAGE_OVERRIDE  override file, default $AGENTNET_HOME/state/usage-override.
                           Touch it to let heavy work through for 2 hours.
  AGENTNET_USAGE_GUARD_LOG JSONL log, default $AGENTNET_HOME/logs/usage-guard.jsonl; "off" disables
"""
import json, os, re, sqlite3, sys, time

T0 = time.time()
HOME = os.path.expanduser(os.environ.get("AGENTNET_HOME") or "~/.local/share/agentnet")
HEAVY_TOOLS = {"Agent", "Task", "Workflow", "TeamCreate"}
HEAVY_BASH = re.compile(
    r"\b(xcodebuild|swift (build|test)|(bun|npm|pnpm|yarn) run build|npm (ci|install)|pnpm (build|install)"
    r"|docker (build|compose up)|cargo build|gradle|pip install|uv pip install|train|fine-?tune)\b",
    re.I,
)
NAMES = {"five_hour": "5-hour", "seven_day": "weekly"}
LINE_MIN, LINE_MAX, LINE_DEFAULT = 50.0, 99.0, 95.0


def num(x, d=None):
    try:
        return float(x)
    except (TypeError, ValueError):
        return d


def load(path):
    try:
        with open(path) as f:
            return json.load(f)
    except Exception:
        return None


def runs_on():
    """(provider, account) of this agent's newest run; the default account when it is no agent or the row cannot be read."""
    name = os.environ.get("AGENTNET_AGENT")
    if not name:
        return "claude-code", "main"
    try:
        con = sqlite3.connect(f"file:{os.path.join(HOME, 'data', 'agentnet.db')}?mode=ro", uri=True, timeout=0.5)
        row = con.execute("SELECT provider, account FROM agents WHERE name = ? ORDER BY gen DESC LIMIT 1", (name,)).fetchone()
        con.close()
    except sqlite3.Error:
        row = None
    return ((row and row[0]) or "claude-code", (row and row[1]) or "main")


def snapshots(account="main"):
    """[(ts, [(key, pct, resets_at)])] from both sources; a second account has its own file and no status line snapshot."""
    out = []
    path = os.environ.get("AGENTNET_USAGE_FILE") or os.path.join(HOME, "data", "claude-usage.json")
    own = f"claude-usage-{account}.json"
    if account != "main" and os.path.basename(path) != own:
        path = os.path.join(os.path.dirname(path), own)
    a = load(path)
    last = a.get("last") if isinstance(a, dict) else None
    if isinstance(last, dict) and isinstance(last.get("windows"), list):
        out.append((num(last.get("fetchedAt"), 0), [(w.get("key"), num(w.get("pct"), 0), num(w.get("resetsAt"))) for w in last["windows"] if isinstance(w, dict)]))
    s = None if account != "main" else load(os.environ.get("AGENTNET_USAGE_SNAPSHOT") or os.path.expanduser("~/.claude/hooks/state/usage.json"))
    if isinstance(s, dict) and isinstance(s.get("windows"), dict):
        out.append((num(s.get("ts"), 0), [(k, num(w.get("used"), 0), num(w.get("resets_at"))) for k, w in s["windows"].items() if isinstance(w, dict)]))
    return out


def clamp(x):
    n = num(x)
    return LINE_DEFAULT if n is None else max(LINE_MIN, min(LINE_MAX, n))


def value(node):
    return node.get("value") if isinstance(node, dict) else node


def stop_lines(now):
    """({window: line}, note): the override file, then the env, then the routing config, then 95."""
    o = load(os.environ.get("AGENTNET_USAGE_LIMIT_FILE") or os.path.expanduser("~/.claude/hooks/state/usage-limit.json"))
    if isinstance(o, dict) and (num(o.get("until"), 0) or 0) > now and num(o.get("limit")) is not None:
        return {k: clamp(o["limit"]) for k in NAMES}, " (temporary override)"
    if num(os.environ.get("AGENTNET_USAGE_LIMIT")) is not None:
        return {k: clamp(os.environ["AGENTNET_USAGE_LIMIT"]) for k in NAMES}, ""
    cfg = load(os.environ.get("AGENTNET_ROUTING_FILE") or os.environ.get("MODEL_ROUTING_FILE") or os.path.join(HOME, "config", "model-routing.json"))
    r = (((cfg or {}).get("usage") or {}).get("modes") or {}).get("reserve") if isinstance(cfg, dict) else None
    r = r if isinstance(r, dict) else {}
    old = value(r.get("min_pct"))
    return {k: clamp(value(r[k]) if k in r else old) for k in NAMES}, ""


def log(rec):
    path = os.environ.get("AGENTNET_USAGE_GUARD_LOG") or os.path.join(HOME, "logs", "usage-guard.jsonl")
    if path == "off":
        return
    try:
        rec.update(ts=time.strftime("%Y-%m-%dT%H:%M:%S"), ms=int((time.time() - T0) * 1000))
        if os.environ.get("AGENTNET_AGENT"):
            rec["agent"] = os.environ["AGENTNET_AGENT"]
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "a") as f:
            f.write(json.dumps(rec) + "\n")
    except Exception:
        pass


def main():
    d = json.load(sys.stdin)
    tool = d.get("tool_name") or ""
    cmd = str((d.get("tool_input") or {}).get("command") or "") if tool == "Bash" else ""
    heavy = tool in HEAVY_TOOLS or bool(d.get("agent_id") or d.get("agent_type")) or bool(cmd and HEAVY_BASH.search(cmd))
    if not heavy:
        return 0
    provider, account = runs_on()
    if provider != "claude-code":
        return 0
    now = time.time()
    ov = os.environ.get("AGENTNET_USAGE_OVERRIDE") or os.path.join(HOME, "state", "usage-override")
    try:
        if now - os.path.getmtime(ov) < 2 * 3600:
            return 0
    except OSError:
        pass
    lines, note = stop_lines(now)
    max_age = num(os.environ.get("AGENTNET_USAGE_MAX_AGE_H"), 3.0) * 3600
    fresh = [s for s in snapshots(account) if s[0] and now - s[0] < max_age]
    if not fresh:
        return 0
    _, windows = max(fresh, key=lambda s: s[0])
    for key, pct, resets in windows:
        if key not in NAMES or (resets and resets < now) or pct < lines[key]:
            continue
        limit = lines[key]
        when = f" It resets {time.strftime('%a %H:%M', time.localtime(resets))}." if resets else ""
        log({"reason": "blocked " + tool, "window": key, "used": round(pct)})
        print(f"Usage guard: the Claude {NAMES[key]} window is at {pct:.0f}% (its stop line is {limit:.0f}%{note}).{when} Heavy work "
              f"(agents, sub-agents, builds, training) is blocked; chat and light checks still work. Stop the heavy task and "
              f"tell the user. To allow it for 2 hours, the user can run: touch \"{ov}\"", file=sys.stderr)
        return 2
    return 0


try:
    code = main()
except BaseException:
    code = 0
sys.exit(code)
