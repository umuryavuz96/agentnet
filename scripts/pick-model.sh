#!/usr/bin/env bash
# pick-model.sh: deterministic model + effort picker for agent spawns.
# Standard: docs/model-routing.md. Tunables: $AGENTNET_HOME/config/model-routing.json
# (missing/invalid -> built-in defaults + warning).
# Usage: pick-model.sh --role <web-dev-1|backend|qa|...> --scope 1-5 --novelty 1-3 --risk 0-3
#          [--expect low|normal|high] [--ask "<the owner's words>"] [--explicit haiku|sonnet|opus|fable]
#          [--usage <pct>] [--windows five_hour=<pct>[/<hours left>],seven_day=<pct>[/<hours left>]] [--job "<text>"] [--no-log]
#        pick-model.sh --write-default-config     (writes the defaults file if it does not exist)
#        pick-model.sh --mode-json [--windows ...] (prints the usage mode and each window's pace ratio H as JSON; the service reads it)
# Usage mode: per window H = (stop - used%) / (stop x hours_left / window_hours); H = 1 is exactly on pace to reach the stop line at the reset.
#   used >= stop -> reserve; H < usage.modes.eco.below_h (0.8) -> eco; H < usage.modes.careful.below_h (1.0) -> careful; else normal. The strictest window wins.
# Prints: mode=<m> model=<alias> effort=<level> score=<n> usage=<pct> pace=<window>:<H>,... reason=<short>   (warnings on stderr)
# Exit: 0 ok, 1 bad input, 2 blocked (reserve mode, no override file).
PICK_MODEL_DIR=$(cd "$(dirname "$0")" && pwd) && export PICK_MODEL_DIR
exec /usr/bin/env python3 - "$@" <<'PY'
import argparse, copy, json, os, re, sys, time, datetime

H = os.path.expanduser
AGH = H(os.environ.get("AGENTNET_HOME") or "~/.local/share/agentnet")
CFG = H(os.environ.get("MODEL_ROUTING_FILE") or os.path.join(AGH, "config", "model-routing.json"))
OVERRIDE = H(os.environ.get("AGENTNET_USAGE_OVERRIDE") or "")  # off unless set; a file younger than 2 h lifts the reserve block
# A temporary stop line for both windows, {"limit": <50-99>, "until": <epoch>, "why": "..."}; ignored once "until" has passed.
LIMIT_FILE = H(os.environ.get("AGENTNET_USAGE_LIMIT_FILE") or "~/.claude/hooks/state/usage-limit.json")
WINDOWS = ("five_hour", "seven_day")
LINE_MIN, LINE_MAX, LINE_DEFAULT = 50, 99, 95
MODELS = ["haiku", "sonnet", "opus", "fable"]
EFFORTS = ["low", "medium", "high", "xhigh", "max"]

# The defaults are config/model-routing.json next to this script's folder: the one shipped file the service also reads.
DEFAULTS = json.load(open(os.path.join(os.environ["PICK_MODEL_DIR"], "..", "config", "model-routing.json")))

def V(x): return x["value"] if isinstance(x, dict) and "value" in x else x

def merge(base, over):
    for k, v in over.items():
        if isinstance(v, dict) and isinstance(base.get(k), dict) and "value" not in base[k]: merge(base[k], v)
        elif isinstance(base.get(k), dict) and "value" in base[k]: base[k]["value"] = V(v)
        else: base[k] = v
    return base

def validate(c):
    for b in V(c["bands"]):
        assert b["model"] in MODELS and b["effort"] in EFFORTS
    m = [b["max_score"] for b in V(c["bands"])]
    assert m[-1] is None and all(isinstance(x, int) for x in m[:-1]) and m[:-1] == sorted(m[:-1])
    mo = c["usage"]["modes"]
    assert 0 < V(mo["eco"]["below_h"]) < V(mo["careful"]["below_h"])
    for w in WINDOWS: assert isinstance(V(mo["reserve"][w]), int) and LINE_MIN <= V(mo["reserve"][w]) <= LINE_MAX
    for r in c["roles"].values(): assert isinstance(r["points"], int) and r.get("min_model", "") in MODELS + [""]

warns = []
def clamp_line(x):
    try: return max(LINE_MIN, min(LINE_MAX, int(round(float(x)))))
    except (TypeError, ValueError): return LINE_DEFAULT

def migrate(raw):
    """An old config has one reserve.min_pct: it becomes the line of both windows. The old careful/eco min_pct lines and the pace block are dropped: the H cuts replace them."""
    u = raw.get("usage") or {}
    u.pop("pace", None)
    for m in ("careful", "eco"):
        c = (u.get("modes") or {}).get(m)
        if isinstance(c, dict): c.pop("min_pct", None)
    r = (u.get("modes") or {}).get("reserve")
    if isinstance(r, dict) and "min_pct" in r:
        old = clamp_line(V(r.pop("min_pct")))
        for w in WINDOWS: r.setdefault(w, old)
    return raw

def load_cfg():
    c = copy.deepcopy(DEFAULTS)
    if not os.path.exists(CFG): return c  # built-in defaults, no noise on a fresh install
    try:
        c = merge(c, migrate(json.load(open(CFG)))); validate(c)
    except Exception as e:
        warns.append(f"WARNING: {CFG} invalid ({e!r}), using built-in defaults"); return copy.deepcopy(DEFAULTS)
    return c

def stop_lines(cfg):
    """({window: line}, source): the temporary override file wins while it has not expired."""
    try:
        o = json.load(open(LIMIT_FILE))
        if float(o.get("until", 0)) > time.time():
            return {w: clamp_line(o["limit"]) for w in WINDOWS}, "override"
    except Exception: pass
    return {w: V(cfg["usage"]["modes"]["reserve"][w]) for w in WINDOWS}, "config"

def live_windows(cfg):
    """{key: (pct, hours_left or None, window_hours)} from the file in AGENTNET_USAGE_FILE. Off (empty) when the variable is unset."""
    f = os.environ.get("AGENTNET_USAGE_FILE")
    if not f: return {}, "none"
    now = time.time()
    hours = lambda k: 5 if k.startswith("five_hour") else 168
    try:
        l = json.load(open(H(f)))["last"]
        if now - l["fetchedAt"] >= V(cfg["usage"]["stale_hours"]) * 3600: return {}, "none(stale)"
        ws = {w["key"]: (w["pct"], (float(w["resetsAt"]) - now) / 3600 if w.get("resetsAt") else None, w.get("hours") or hours(w["key"])) for w in l.get("windows", [])}
    except Exception: return {}, "none(unreadable)"
    ws = {k: v for k, v in ws.items() if k in ("five_hour", "seven_day") and not (v[1] is not None and v[1] < 0)}
    return ws, "file"

H_MAX = 99.0  # H when no time is left: the window is about to reset, so any room under the stop line is fine
def pace_mode(ws, lines, cuts, drive="max"):
    """The one place the usage mode is worked out (the service calls this script with --mode-json).
    ws {key: (pct, hours_left or None, window_hours)}; lines {key: stop %}; cuts (careful_below_h, eco_below_h).
    Per window H = (stop - used) / (stop x hours_left / window_hours). Edge cases:
      used >= stop          -> reserve, whatever the time left (every window, also one `drive` leaves out)
      no hours left (None)  -> no pace to judge: H is None and the window is normal; only its stop line applies
      hours left <= 0       -> H = H_MAX (normal); hours left above the window length count as the whole window
    Only the windows `drive` names (max = both) set careful and eco; the strictest of them wins."""
    order = ["normal", "careful", "eco", "reserve"]
    out = []
    for k in WINDOWS:
        if k not in ws: continue
        pct, left, hrs = ws[k]; stop = lines[k]
        h = None; at_c = at_e = None; m = "normal"
        if left is not None:
            left = max(0.0, min(float(left), float(hrs)))
            share = left / hrs
            h = H_MAX if stop * share <= 0 else min(H_MAX, (stop - pct) / (stop * share))
            at_c, at_e = (max(0.0, stop * (1 - c * share)) for c in cuts)
        if pct >= stop: m = "reserve"
        elif h is not None and (drive == "max" or drive == k): m = "eco" if h < cuts[1] else "careful" if h < cuts[0] else "normal"
        out.append({"key": k, "pct": pct, "hoursLeft": left, "stop": stop, "h": h, "mode": m, "carefulAt": at_c, "ecoAt": at_e})
    mode = max((w["mode"] for w in out), key=order.index, default="normal")
    return {"mode": mode, "windows": out, "cuts": {"careful": cuts[0], "eco": cuts[1]},
            "stoppedBy": next((w["key"] for w in out if w["mode"] == "reserve"), None)}

def pace_text(res):
    """pace=five_hour:1.79,seven_day:0.64 (n/a where the window has no time left to judge)."""
    return ",".join(w["key"] + ":" + ("n/a" if w["h"] is None else f"{w['h']:.2f}") for w in res["windows"]) or "none"

p = argparse.ArgumentParser(prog="pick-model.sh")
p.add_argument("--write-default-config", action="store_true")
p.add_argument("--role"); p.add_argument("--scope", type=int, choices=range(1, 6))
p.add_argument("--novelty", type=int, choices=range(1, 4)); p.add_argument("--risk", type=int, choices=range(0, 4))
p.add_argument("--expect", choices=["low", "normal", "high"]); p.add_argument("--ask", default="")
p.add_argument("--explicit", choices=MODELS); p.add_argument("--usage", type=float)
p.add_argument("--windows", default="", help="five_hour=<pct>[/<hours left>],seven_day=<pct>[/<hours left>]: per-window usage and time left, each checked against its own stop line and pace")
p.add_argument("--mode-json", action="store_true", help="print the usage mode and each window's pace ratio H as JSON, then exit")
p.add_argument("--job", default=""); p.add_argument("--no-log", action="store_true")
p.add_argument("--facts", default="", help="where scope/novelty/risk/ask came from (the service's brief reading), shown in the reason")
try: a = p.parse_args(sys.argv[1:])
except SystemExit as e: sys.exit(1 if e.code else 0)

if a.write_default_config:
    if os.path.exists(CFG): print(f"exists: {CFG}"); sys.exit(0)
    os.makedirs(os.path.dirname(CFG), exist_ok=True)
    json.dump(DEFAULTS, open(CFG, "w"), indent=2); print(f"wrote {CFG}"); sys.exit(0)
def gather(cfg):
    """(windows, source, usage %) from --windows / --usage, else the live usage file. A window is (pct, hours_left or None, window_hours)."""
    flag_ws = {}
    for part in filter(None, a.windows.split(",")):
        k, _, v = part.partition("=")
        if k.strip() not in WINDOWS:
            print(f"--windows: unknown window '{k}', known: {', '.join(WINDOWS)}", file=sys.stderr); sys.exit(1)
        pct, _, left = v.partition("/")
        try: flag_ws[k.strip()] = (float(pct), float(left) if left else None, 5 if k.strip() == "five_hour" else 168)
        except ValueError: print(f"--windows: bad percent '{v}'", file=sys.stderr); sys.exit(1)
    if flag_ws: return flag_ws, "flag", (max(v[0] for v in flag_ws.values()) if a.usage is None else a.usage)
    if a.usage is not None: return {}, "flag", a.usage
    ws, usrc = live_windows(cfg)
    pick = V(cfg["usage"]["window"])
    sel = ws if pick == "max" else {k: v for k, v in ws.items() if k == pick}
    return ws, usrc, max((v[0] for v in sel.values()), default=0.0)

def cuts_of(cfg): return (float(V(cfg["usage"]["modes"]["careful"]["below_h"])), float(V(cfg["usage"]["modes"]["eco"]["below_h"])))

if a.mode_json:
    cfg = load_cfg(); lines, lsrc = stop_lines(cfg); ws, usrc, usage = gather(cfg)
    res = pace_mode(ws, lines, cuts_of(cfg), V(cfg["usage"]["window"]))
    print(json.dumps({**res, "usage": usage, "source": usrc, "stop": lines, "stopSource": lsrc, "pace": pace_text(res)}))
    for w in warns: print(w, file=sys.stderr)
    sys.exit(0)
if None in (a.role, a.scope, a.novelty, a.risk):
    print("need --role --scope --novelty --risk", file=sys.stderr); sys.exit(1)

cfg = load_cfg()
ROLES, MO = cfg["roles"], cfg["usage"]["modes"]
rname = re.sub(r"-\d+$", "", a.role.lower())
if rname not in ROLES:
    print(f"unknown role '{rname}', known: {', '.join(sorted(ROLES))}", file=sys.stderr); sys.exit(1)
R = ROLES[rname]

# expectation + explicit model from the owner's words (flags win over --ask)
ask = a.ask.lower()
has = lambda words: any(re.search(r"\b" + re.escape(w) + r"\b", ask) for w in words)
expect = a.expect or ("high" if has(V(cfg["expect_keywords"]["high"])) else "low" if has(V(cfg["expect_keywords"]["low"])) else "normal")
# a model counts only when asked for ("use opus", "on fable", "with sonnet"), never in "other model than the opus builder"
# a sentence that ends in "?" is a question or a complaint ("you run it with haiku ?really"), not a request: it names no model
req_ask = " ".join(x for x in re.findall(r"[^.!?\n]*[.!?\n]|[^.!?\n]+$", ask) if not x.endswith("?"))
explicit = a.explicit or next((m for m in MODELS if re.search(r"\b(?:use|using|on|with|in)\s+" + m + r"\b", req_ask)
                               and not re.search(r"\b(?:than|not|except)\s+(?:the\s+)?" + m + r"\b", req_ask)), None)

# usage -> mode: the pace ratio H per window (pace_mode above); a bare --usage number has no window and no time, so only the stop line applies
lines, lsrc = stop_lines(cfg)
ws, usrc, usage = gather(cfg)
res = pace_mode(ws, lines, cuts_of(cfg), V(cfg["usage"]["window"]))
mode, stopped, pace = res["mode"], res["stoppedBy"], pace_text(res)
if stopped is None and not ws and a.usage is not None and usage >= min(lines.values()): mode, stopped = "reserve", "usage"
override = bool(os.environ.get("AGENTNET_USAGE_OVERRIDE")) and os.path.exists(OVERRIDE) and time.time() - os.path.getmtime(OVERRIDE) < 7200
eco = mode == "eco" or (mode == "reserve" and override)

P = cfg["points"]
score = ((a.scope - 1) * V(P["scope_step"]) + (a.novelty - 1) * V(P["novelty_step"]) + a.risk * V(P["risk_step"])
         + R["points"] + V(cfg["expect"][expect]))
band = next(b for b in V(cfg["bands"]) if b["max_score"] is None or score <= b["max_score"])
model, effort = band["model"], band["effort"]
notes = [f"scope{a.scope} nov{a.novelty} risk{a.risk} {rname}{R['points']:+d} expect:{expect}"]
if a.facts: notes.append(a.facts)
lower = lambda e, n: EFFORTS[max(0, EFFORTS.index(e) - n)]
idx = MODELS.index
F = cfg["floors"]

if mode == "careful":
    C = MO["careful"]
    if model == "fable" and not V(C["allow_fable"]): model = "opus"; notes.append("careful:fable->opus")
    if model == "opus" and score < V(C["opus_min_score"]): model, effort = "sonnet", "high"; notes.append("careful:opus->sonnet")
    if V(C["effort_drop"]): effort = lower(effort, V(C["effort_drop"])); notes.append(f"careful:-{V(C['effort_drop'])} effort")
elif eco:
    E = MO["eco"]
    cap = V(E["light_model"]) if R["light"] else V(E["builder_max_model"])
    if R["light"] or idx(model) > idx(cap): model = cap
    if EFFORTS.index(effort) > EFFORTS.index(V(E["max_effort"])): effort = V(E["max_effort"])
    notes.append(f"eco:cap {cap}/{V(E['max_effort'])}")
# safety floors: writers never on haiku; risky work keeps sonnet/high; irreversible work wants opus
if R["writes"] and model == "haiku": model = "sonnet"; notes.append("floor:writer>=sonnet")
if a.risk >= V(F["risk_sonnet_high"]):
    if model == "haiku": model = "sonnet"; notes.append("floor:risk>=sonnet")
    if model == "sonnet" and not eco and EFFORTS.index(effort) < 2: effort = "high"; notes.append("floor:risk>=high")
if a.risk >= V(F["risk_opus"]) and idx(model) < idx("opus"):
    if eco: warns.append("WARNING: risk-3 job in eco mode capped below opus; defer it or get the owner's explicit ok")
    else: model, effort = "opus", ("medium" if EFFORTS.index(effort) < 1 else effort); notes.append("floor:risk3>=opus")

# the role's model floor (designer and creative -> fable): it beats the score and careful mode; eco keeps its ceiling
mm = R.get("min_model") or ""
if mm in MODELS and idx(model) < idx(mm):
    cap = V(MO["eco"]["builder_max_model"]) if R["writes"] else V(MO["eco"]["light_model"])
    if eco and idx(mm) > idx(cap):
        if idx(model) < idx(cap): model = cap
        warns.append(f"WARNING: role floor {mm} for {rname} capped at {model} in eco mode; name the model to override")
    else: model = mm; notes.append(f"role:{rname}>={mm}")

routed = model
if explicit:
    if explicit != model:
        warns.append(f"explicit model overrode routing: {model} -> {explicit}")
        effort = "high" if expect == "high" or score >= V(MO["careful"]["opus_min_score"]) else "medium"
        if eco and EFFORTS.index(effort) > EFFORTS.index(V(MO["eco"]["max_effort"])): effort = V(MO["eco"]["max_effort"])
    model = explicit; notes.append(f"explicit:{explicit} (the owner wins)")
    if eco: warns.append(f"WARNING: eco mode (usage {usage:g}%) but the owner named {explicit}; honoring it, mention the usage in the spawn report")

status, code = "ok", 0
if mode == "reserve":
    if override: notes.append("reserve:override active, eco rules")
    else:
        status, code = "blocked", 2
        at = (f"{'5-hour' if stopped == 'five_hour' else 'weekly'} window {ws[stopped][0]:g}% >= its stop line {lines[stopped]}"
              if stopped in ws else f"usage {usage:g}% >= stop line {min(lines.values())}") + (" (temporary override)" if lsrc == "override" else "")
        warns.append(f"BLOCKED: reserve mode ({at}). No new heavy work; "
                     f"chat/light checks only. set AGENTNET_USAGE_OVERRIDE to a file path and touch it to lift this for 2 h")
if eco:
    E = MO["eco"]
    warns.append(f"eco: max {V(E['max_active_teams'])} active job team(s), max {V(E['max_agents_per_team'])} agents per team, "
                 "reuse an existing agent before spawning, in-process subagents only for tiny lookups; "
                 "for checkable work run low first and re-run only failures higher")

reason = "; ".join(notes)
print(f"mode={mode} model={model} effort={effort} score={score} usage={usage:g} pace={pace} reason={reason}")
for w in warns: print(w, file=sys.stderr)
if not a.no_log:
    log = H(os.environ.get("MODEL_ROUTING_LOG") or os.path.join(AGH, "logs", "model-routing.jsonl")); os.makedirs(os.path.dirname(log), exist_ok=True)
    with open(log, "a") as fh:
        fh.write(json.dumps({"ts": datetime.datetime.now().astimezone().isoformat(timespec="seconds"),
            "agent": a.role, "job": a.job, "mode": mode, "usage": usage, "pace": pace, "usage_src": usrc,
            "inputs": {"role": rname, "scope": a.scope, "novelty": a.novelty, "risk": a.risk, "expect": expect,
                       "explicit": explicit, "ask": a.ask, "facts": a.facts},
            "routed": routed, "model": model, "effort": effort, "score": score, "status": status,
            "reason": reason, "warnings": warns}) + "\n")
sys.exit(code)
PY
