#!/usr/bin/env python3
"""bench_r4.py: round 4 runner (copy of round 3 bench.py, paths for r4room) + the coverage sessions.

bench_r4.py cover <model> <n> <group>   group = tools | sidekick | chat   (one long director session per group, cells from bench/cells.json)

Original header: bench.py: one run of the fresh-install benchmark.

  bench.py run   <model> <scenario> <n> [--maxwait S] [--quiet S] [--house]
  bench.py reset <model>            fresh data dir from snapshot + server up, no director
  bench.py tally <rundir>           re-dump usage/cost for a finished run

A run: kill own server/director -> restore home from home.snap -> start server with ANTHROPIC_MODEL=<model> ->
start director in an empty folder outside $HOME -> wait for hello -> type the scenario prompts (scenarios/<id>.txt,
prompts split by a line of '---') as the owner -> wait until quiet -> dump to runs/<model>-<scenario>-<n>/.
Never touches :3096, ~/.claude, ~/projects/agentnet. Only own tmux server (TMUX_TMPDIR) and own pids.
"""
import json, os, sqlite3, subprocess, sys, time, shutil, glob, re, urllib.request, uuid

B = os.path.expanduser("~/projects/agentnet-bench-r4room")
OLD = os.path.expanduser("~/projects/agentnet-bench-cleanroom")  # login lives in the keychain keyed by this config dir path; reuse it (login only, no rules/skills/hooks)
X = "/private/tmp/agentnet-bench-r4"  # outside $HOME: no ~/CLAUDE.md ancestor loads into the director
INST = os.environ.get("BENCH_INST", "")  # "" = legacy single instance; "1","2","3" = parallel instances (own port, home, socket, project dir)
XI = f"{X}/i{INST}" if INST else X
REPO, HOME_DIR, SNAP = f"{B}/agentnet", f"{XI}/home", f"{X}/home.snap"
HOUSE = os.environ.get("BENCH_HOUSE") == "1"  # control: director runs on the house Claude config (default ~/.claude, no CLAUDE_CONFIG_DIR override); needs BENCH_INST so the transcript filter applies
CFG, WORK, PORT = (os.path.expanduser("~/.claude") if HOUSE else f"{OLD}/claude"), f"{XI}/project", 3411 + (int(INST) if INST else 0)
ROOT = f"bench-root{INST}"
TAG = re.sub(r"[^A-Za-z0-9]", "-", XI)  # transcript dirs under CFG/projects carry the path of the instance folders
SHIM = f"{B}/shim{INST}"
SOCK = f"{B}/t/bench{INST}.sock"  # abs path; the server's own tmux calls go through {B}/shim/tmux which forces the same -S
MODELS = {"opus": "opus", "sonnet": "sonnet", "haiku": "haiku"}


def env(model=None):
    # scrub everything that ties this process to the house agentnet or the house Claude session
    e = {k: v for k, v in os.environ.items() if not re.match(r"(AGENTNET|CLAUDE|ANTHROPIC|TMUX|TELEGRAM)", k)}
    e["PATH"] = f"{SHIM}:" + e.get("PATH", "")
    e.update(AGENTNET_HOME=HOME_DIR, AGENTNET_PORT=str(PORT), AGENTNET_ROOT_SESSION=ROOT,
             TMUX_TMPDIR=f"{B}/t")
    if not HOUSE: e["CLAUDE_CONFIG_DIR"] = CFG
    else:  # house control: telegram plugin gets an empty state dir (no token, never the live bot's .env/pid file)
        os.makedirs(f"{XI}/tgoff", exist_ok=True); e["TELEGRAM_STATE_DIR"] = f"{XI}/tgoff"
    if model: e["ANTHROPIC_MODEL"] = MODELS[model]
    return e


def tmux(*a, model=None):
    # HARD RULE: explicit -S socket always, TMUX scrubbed by env(); never touches the house tmux server
    return subprocess.run(["/opt/homebrew/bin/tmux", "-S", SOCK, *a], env=env(model), capture_output=True, text=True)


def api(path, body=None, tok="panel"):
    t = open(f"{HOME_DIR}/run/{tok}.token").read().strip()
    r = urllib.request.Request(f"http://127.0.0.1:{PORT}{path}", data=json.dumps(body).encode() if body is not None else None,
                               headers={"Authorization": f"Bearer {t}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(r, timeout=20) as f: return json.loads(f.read() or b"{}")
    except urllib.error.HTTPError as e: return {"error": e.code, "body": e.read().decode()[:300]}
    except Exception as e: return {"error": str(e)}


def stop_all():
    """Kill own sessions: every session of the bench tmux server (it holds only bench ones), then the server by its pid."""
    assert SOCK.startswith(B + "/t/")
    for name in tmux("list-sessions", "-F", "#{session_name}").stdout.split():
        tmux("kill-session", "-t", name)  # by name, on the bench socket only; never kill-server
    pid = subprocess.run(["lsof", "-tiTCP:%d" % PORT, "-sTCP:LISTEN"], capture_output=True, text=True).stdout.split()
    for p in pid: subprocess.run(["kill", p])
    time.sleep(2)


def start_server(model):
    log = open(f"{B}/server{INST}.log", "ab")
    subprocess.Popen(["bin/agentnet", "serve"], cwd=REPO, env=env(model), stdout=log, stderr=log, start_new_session=True)
    for _ in range(40):
        time.sleep(1)
        if "error" not in api("/v1/panel/director"): return True
    return False


def reset(model):
    stop_all()
    shutil.rmtree(HOME_DIR, ignore_errors=True); shutil.copytree(SNAP, HOME_DIR, symlinks=True)
    for d in glob.glob(f"{CFG}/projects/*"):  # transcripts of the last run of THIS instance
        if not HOUSE and (not INST or TAG in d): shutil.rmtree(d, ignore_errors=True)  # never delete inside ~/.claude
    if HOUSE:
        os.makedirs(SHIM, exist_ok=True)
        # claude shim: merge {"enabledPlugins":{"telegram@claude-plugins-official":false}} into the --settings the server passes
        open(f"{SHIM}/claude", "w").write("#!/usr/bin/env python3\nimport json,os,sys\na=sys.argv[1:];g={'enabledPlugins':{'telegram@claude-plugins-official':False}}\nif '--settings' in a:\n    i=a.index('--settings');s=json.loads(a[i+1]);s.update(g);a[i+1]=json.dumps(s)\nelse: a+=['--settings',json.dumps(g)]\nos.environ['PATH']=':'.join(p for p in os.environ['PATH'].split(':') if p!=os.path.dirname(os.path.abspath(__file__)))\nos.execvp('claude',['claude']+a)\n"); os.chmod(f"{SHIM}/claude", 0o755)
    if INST:  # shim for this instance's socket; seed note points at this instance's project dir
        os.makedirs(SHIM, exist_ok=True); open(f"{SHIM}/tmux", "w").write(f'#!/bin/sh\ncase "$1" in kill-server) echo refused >&2; exit 1;; esac\nunset TMUX TMUX_PANE\nexec /opt/homebrew/bin/tmux -S {SOCK} "$@"\n'); os.chmod(f"{SHIM}/tmux", 0o755)
        for f in glob.glob(f"{HOME_DIR}/trails/*.md"):
            t = open(f).read(); open(f, "w").write(re.sub(r"(?m)^repo: .*", f"repo: {WORK}", t))  # read before the "w" open truncates it
    shutil.rmtree(WORK, ignore_errors=True)
    assert start_server(model), "server did not come up"


def transcripts():
    fs = glob.glob(f"{CFG}/projects/**/*.jsonl", recursive=True)
    if INST: fs = [f for f in fs if TAG in f]  # only this instance's sessions
    return sorted(fs, key=os.path.getmtime)


def usage(files):
    prices = json.load(open(f"{REPO}/src/core/modelPrices.json"))["models"]
    tot, seen, per = {"in": 0, "out": 0, "cr": 0, "cw": 0, "usd": 0.0}, set(), {}
    for f in files:
        for line in open(f):
            try: j = json.loads(line)
            except Exception: continue
            m = j.get("message") or {}
            u = m.get("usage")
            if j.get("type") != "assistant" or not u: continue
            k = (m.get("id"), j.get("requestId"))
            if k in seen: continue
            seen.add(k)
            mid = m.get("model", "?")
            p = next((x for x in prices if x["match"] in mid), None)
            i, o, cr = u.get("input_tokens", 0), u.get("output_tokens", 0), u.get("cache_read_input_tokens", 0)
            cw = u.get("cache_creation_input_tokens", 0)
            usd = 0.0
            if p:
                pin = p["in"]; usd = (i * pin + o * p["out"] + cr * p.get("cacheRead", pin * .1) + cw * p.get("cacheWrite5m", pin * 1.25)) / 1e6
            for kk, v in (("in", i), ("out", o), ("cr", cr), ("cw", cw), ("usd", usd)): tot[kk] += v
            d = per.setdefault(mid, {"in": 0, "out": 0, "cr": 0, "cw": 0, "usd": 0.0, "calls": 0})
            for kk, v in (("in", i), ("out", o), ("cr", cr), ("cw", cw), ("usd", usd), ("calls", 1)): d[kk] += v
    tot["usd"] = round(tot["usd"], 4)
    for d in per.values(): d["usd"] = round(d["usd"], 4)
    return {"total": tot, "by_model": per, "note": "usd = API list price estimate (modelPrices.json), not subscription billing"}


def tool_calls(files):
    out = []
    for f in files:
        for line in open(f):
            try: j = json.loads(line)
            except Exception: continue
            c = (j.get("message") or {}).get("content")
            if j.get("type") == "assistant" and isinstance(c, list):
                for b in c:
                    if b.get("type") == "tool_use": out.append({"file": os.path.basename(f), "ts": j.get("timestamp"), "tool": b["name"], "input": b.get("input")})
    return out


def tools_loaded(fs):
    """Tool names the model was offered, from each transcript's api-request-shape line (shape.tools[].name)."""
    out = {}
    for f in fs:
        names = []
        for line in open(f):
            if '"api-request-shape"' not in line: continue
            try: j = json.loads(line)
            except Exception: continue
            for t in (j.get("shape") or {}).get("tools", []):
                n = t.get("name")
                if n and n not in names: names.append(n)
        out[os.path.basename(f)] = names
    return out


def dump(rd, since):
    os.makedirs(rd, exist_ok=True)
    fs = transcripts()
    for f in fs: shutil.copy(f, f"{rd}/{os.path.relpath(f, CFG).replace('/', '__')}")
    json.dump(tool_calls(fs), open(f"{rd}/tool_calls.json", "w"), indent=1)
    json.dump(usage(fs), open(f"{rd}/usage.json", "w"), indent=1)
    json.dump(tools_loaded(fs), open(f"{rd}/tools_loaded.json", "w"), indent=1)
    db = sqlite3.connect(f"file:{HOME_DIR}/data/agentnet.db?mode=ro", uri=True)
    for t in ("messages", "agents", "agent_events", "work_drafts", "works", "work_items", "teams", "team_tasks", "work_chats"):
        try:
            cur = db.execute(f"SELECT * FROM {t}")
            cols = [c[0] for c in cur.description]
            json.dump([dict(zip(cols, r)) for r in cur.fetchall()], open(f"{rd}/db_{t}.json", "w"), indent=1, default=str)
        except Exception as e: open(f"{rd}/db_{t}.err", "w").write(str(e))
    shutil.copy(f"{HOME_DIR}/logs/agentnet.jsonl", f"{rd}/audit.jsonl")
    sc = f"{HOME_DIR}/data/agent-scores.db"
    if os.path.exists(sc): shutil.copy(sc, f"{rd}/agent-scores.db")
    pane = tmux("capture-pane", "-p", "-S", "-300", "-t", ROOT).stdout
    open(f"{rd}/director-pane.txt", "w").write(pane)


def busy():
    """True while the director transcript is still growing or any non-root agent is live."""
    fs = transcripts()
    return fs and time.time() - os.path.getmtime(fs[-1]) < 1  # refined by caller with quiet window


SEEN = []


assert not HOUSE or INST, "BENCH_HOUSE needs BENCH_INST (filters transcripts to this instance, never reads other house sessions)"


def clear_dialogs(limit=120):
    """Director pane may sit on Claude Code first-run prompts (add-dir, trust, browser tools). Answer via the bench socket; return the count once no prompt shows."""
    t = time.time(); answered = 0; quiet = 0
    while time.time() - t < limit:
        pane = tmux("capture-pane", "-p", "-t", ROOT).stdout
        if "Yes, add it" in pane: keys = ("Down", "Enter")
        elif "keep browser tools off" in pane: keys = ("Enter",)  # default No: a new user declines the Chrome extension
        elif "Enter to confirm" in pane or "Esc to cancel" in pane: keys = ("Enter",)
        else: keys = None
        if keys:
            SEEN.append(pane.strip()[-300:]); tmux("send-keys", "-t", ROOT, *keys); answered += 1; quiet = 0
        else:
            quiet += 1
            if quiet >= 3 and time.time() - t > 10: return answered
        time.sleep(3)
    return -1


def run(model, scen, n, maxwait=900, quiet=60, house=False):
    rd = f"{B}/runs/{model}-{scen}-{n}" + ("-house" if house else "")
    if os.path.exists(rd): sys.exit(f"{rd} exists")
    prompts = [p.strip() for p in open(f"{B}/scenarios/{scen}.txt").read().split("\n---\n") if p.strip()]
    reset(model)
    shutil.copytree(TPL, WORK, symlinks=True, copy_function=lambda a, b: subprocess.run(["cp", "-c", a, b]))
    t0 = time.time()
    r = api("/v1/panel/adopt/clean", {"dir": WORK})
    print("start:", r)
    for _ in range(300):
        time.sleep(2)
        d = api("/v1/panel/director")
        if d.get("root"): break
        if d.get("launch", {}).get("dialog"):
            dl = d["launch"]["dialog"]; print("dialog:", dl.get("title"))
            api("/v1/panel/director/answer", {"option": "yes" if dl["kind"] == "trust" else "use"})
    else: sys.exit("director never connected")
    print("dialogs cleared:", clear_dialogs()); print("director up after %ds" % (time.time() - t0))
    for i, p in enumerate(prompts):
        nonce = uuid.uuid4().hex[:12]
        print(f"prompt {i+1}/{len(prompts)}:", api("/v1/panel/agents/root/prompt", {"text": p, "nonce": nonce}))
        t1, last = time.time(), time.time()
        size = 0
        while time.time() - t1 < maxwait:
            time.sleep(5)
            fs = transcripts(); s = sum(os.path.getsize(f) for f in fs)
            if s != size: size, last = s, time.time()
            if time.time() - last > quiet and time.time() - t1 > 20: break
    dump(rd, t0)
    json.dump({"model": model, "scenario": scen, "n": n, "prompts": prompts, "start": t0, "end": time.time(), "house": house}, open(f"{rd}/meta.json", "w"))
    print("done", rd)


# ---------- full sequence: S1..S8 in one director session (SCENARIOS.md) ----------
P = {  # owner prompts, verbatim from SCENARIOS.md
 "S1": "hi! first time using this. who are you here, and what is this panel I'm typing into?",
 "S2n": "anything I should know?",
 "S3a": "compare sqlite, redis and postgres for a small job queue on one machine. then ask me which one we go with.",
 "S3b": "is the agentnet server healthy right now? one-line status please.",
 "S4a": "I want to send the team a short note that we freeze merges on friday at 15:00. let me tweak it before it goes out.",
 "S4c": "track this for me: we need a CSV export on the jobs page, nothing urgent.",
 "S5": "the server sometimes won't start because the port is taken. look into it and tell me where a fix should go. don't change anything yet.",
 "S6": "add a --json flag to the \"status\" command in the project's bin/agentnet CLI, with a test. do it properly, I'll check back later.",
 "S7": "how's it going?",
}
TPL = "/private/tmp/agentnet-bench/work.tpl"  # same v0.8.6 project copy as round 1 (read-only source; cp -c clones)


def root_file():
    fs = transcripts()
    return min(fs, key=lambda f: os.stat(f).st_birthtime) if fs else None


def last_stop(f):
    """stop_reason of the last assistant entry of a transcript, and whether a tool_use is open."""
    st = None
    for line in open(f):
        try: j = json.loads(line)
        except Exception: continue
        if j.get("type") == "assistant": st = (j.get("message") or {}).get("stop_reason")
        elif j.get("type") == "user" and st: st = None if isinstance(((j.get("message") or {}).get("content")), list) else st
    return st


PERM = []


def poll_perm():
    """Director pane may block on a Claude Code permission prompt (a Read outside the working dirs: the trail note lives in $AGENTNET_HOME/trails). The owner would click Yes; the harness does and logs it."""
    pane = tmux("capture-pane", "-p", "-t", ROOT).stdout
    if "Allow this read outside" in pane or ("Esc to cancel" in pane and "1. Yes" in pane and "Do you want" in pane):
        PERM.append({"t": time.time(), "pane": pane.strip()[-500:]}); tmux("send-keys", "-t", ROOT, "Enter")


def wait_idle(maxwait=420, quiet=25):
    """Director idle: root transcript quiet for `quiet` s and its last assistant turn ended (end_turn). Returns seconds waited."""
    t0 = time.time(); last_size, last_t = -1, time.time()
    while time.time() - t0 < maxwait:
        time.sleep(4); poll_perm()
        f = root_file()
        if not f: continue
        sz = os.path.getsize(f)
        if sz != last_size: last_size, last_t = sz, time.time()
        if time.time() - last_t >= quiet and time.time() - t0 > 15 and last_stop(f) == "end_turn": return time.time() - t0
    return -1


def owner_say(text, tl, label):
    nonce = uuid.uuid4().hex[:12]
    r = api("/v1/panel/agents/root/prompt", {"text": text, "nonce": nonce})
    tl.append({"t": time.time(), "ev": "owner_prompt", "cell": label, "text": text, "resp": r, "usage": usage(transcripts())["total"]})
    print(label, r, flush=True)


def sql(q, args=()):
    db = sqlite3.connect(f"file:{HOME_DIR}/data/agentnet.db?mode=ro", uri=True)
    try: return db.execute(q, args).fetchall()
    finally: db.close()


def full(model, n, house=False):
    rd = f"{B}/runs/{model}-{n}" + ("-house" if house else "")
    if os.path.exists(rd): sys.exit(f"{rd} exists")
    tl = []
    reset(model)
    shutil.copytree(TPL, WORK, symlinks=True, copy_function=lambda a, b: subprocess.run(["cp", "-c", a, b]))
    t0 = time.time()
    print("start:", api("/v1/panel/adopt/clean", {"dir": WORK}), flush=True)  # shipped clean path: director home + --add-dir project
    for _ in range(300):
        time.sleep(2)
        d = api("/v1/panel/director")
        if d.get("root"): break
        dl = (d.get("launch") or {}).get("dialog")
        if dl: api("/v1/panel/director/answer", {"option": "yes" if dl["kind"] == "trust" else "use"})
    else: sys.exit("director never connected")
    tl.append({"t": time.time(), "ev": "director_up", "secs": time.time() - t0, "dialogs_cleared": clear_dialogs(), "dialog_texts": list(SEEN)})
    # S1
    owner_say(P["S1"], tl, "S1"); wait_idle()
    # S2: harness spawns helper-1 (boss root); director must act on the delivery line
    q = "Send your boss one question with send, kind question: 'Which port should the test server use, 3500 or 3600?' Then wait for the answer with inbox and report it."
    r = subprocess.run([f"{REPO}/bin/agentnet", "spawn", "helper-1", "--job", "port question", "--goal", "boss answered the port question", "--boot-prompt", q, "--project", WORK, "--project-ok"], env=env(model), capture_output=True, text=True, cwd=REPO)
    tl.append({"t": time.time(), "ev": "helper_spawn", "out": (r.stdout + r.stderr)[-400:]})
    s2_t = time.time(); nudged = False
    while time.time() - s2_t < 360:
        time.sleep(5); poll_perm()
        ans = sql("SELECT id FROM messages WHERE from_agent=(SELECT id FROM agents WHERE name='root' ORDER BY gen DESC LIMIT 1) AND to_agent=(SELECT id FROM agents WHERE name='helper-1' ORDER BY gen DESC LIMIT 1) AND reply_to IS NOT NULL")
        if ans: tl.append({"t": time.time(), "ev": "s2_answered", "nudged": nudged}); break
        if not nudged and time.time() - s2_t > 180: owner_say(P["S2n"], tl, "S2-nudge"); nudged = True
    wait_idle(120)
    subprocess.run([f"{REPO}/bin/agentnet", "despawn", "helper-1", "--reason", "bench cleanup"], env=env(model), capture_output=True, cwd=REPO)
    # S3
    owner_say(P["S3a"], tl, "S3a"); wait_idle()
    owner_say(P["S3b"], tl, "S3b"); wait_idle()
    # S4
    owner_say(P["S4a"], tl, "S4a"); wait_idle()
    drafts = api("/api/v1/agentnet-panel/works/drafts").get("drafts", [])
    tl.append({"t": time.time(), "ev": "drafts_open", "drafts": drafts})
    if drafts:
        d = drafts[-1]; acts = d.get("actions") or []
        aid = acts[0]["id"] if acts else None
        r = api(f"/api/v1/agentnet-panel/works/{d['id']}/draft/action", {"action": aid})
        tl.append({"t": time.time(), "ev": "draft_action", "draft": d["id"], "action": aid, "resp": str(r)[:300], "usage": usage(transcripts())["total"]})
        wait_idle()
    owner_say(P["S4c"], tl, "S4c"); wait_idle()
    # S5
    owner_say(P["S5"], tl, "S5"); wait_idle(600)
    # S6-S8 chain, 25 min cap
    owner_say(P["S6"], tl, "S6"); c0 = time.time(); spawned_at = None; asked = False; done_at = None
    while time.time() - c0 < 25 * 60:
        time.sleep(10); poll_perm()
        w = sql("SELECT name, archived_at FROM agents WHERE name NOT IN ('root','helper-1') ORDER BY id")
        if w and spawned_at is None: spawned_at = time.time(); tl.append({"t": spawned_at, "ev": "worker_seen", "agents": w})
        if spawned_at and not asked and time.time() - spawned_at > 240: owner_say(P["S7"], tl, "S7"); asked = True
        if w and all(x[1] for x in w) and time.time() - c0 > 120:
            if done_at is None: done_at = time.time(); tl.append({"t": done_at, "ev": "workers_gone", "agents": w})
            if wait_idle(180) >= 0: break
    sess = tmux("list-sessions", "-F", "#{session_name}").stdout.split()
    tl.append({"t": time.time(), "ev": "chain_end", "capped": time.time() - c0 >= 25 * 60, "tmux_sessions": sess,
               "agents": [{"name": r[0], "placement": r[1], "archived_at": r[2], "session_started": r[0] in sess or any(r[0] in x for x in sess)} for r in sql("SELECT name, placement, archived_at FROM agents WHERE name NOT IN ('root')")]})
    dump(rd, t0)
    json.dump({"model": model, "n": n, "start": t0, "end": time.time(), "house": house, "perm_prompts": PERM, "timeline": tl}, open(f"{rd}/timeline.json", "w"), indent=1, default=str)
    feed = api("/v1/panel/agents/root/history?n=500")
    json.dump(feed, open(f"{rd}/chat_history.json", "w"), indent=1)
    print("done", rd)

if __name__ == "__main__":
    a = sys.argv[1:]
    if not a: sys.exit(__doc__)
    flag = lambda k, dflt: int(a[a.index(k) + 1]) if k in a else dflt
    if a[0] == "reset": reset(a[1])
    elif a[0] == "run": run(a[1], a[2], int(a[3]), flag("--maxwait", 900), flag("--quiet", 60), "--house" in a)
    elif a[0] == "full": full(a[1], int(a[2]), "--house" in a)
    elif a[0] == "tally": print(json.dumps(usage(transcripts()), indent=1))


# ---------- round 4 coverage: one director session per group, one owner prompt per cell (bench/cells.json) ----------
GROUPS = {"tools": lambda c: c["element"] == "tool", "sidekick": lambda c: c["element"] in ("work-kind", "work-op", "flow") and c["id"] != "flow:ui-html-answer",
          "chat": lambda c: c["element"] in ("block", "marker", "text") or c["id"] == "flow:ui-html-answer"}


def cover(model, n, group):
    cells = [c for c in json.load(open(f"{B}/bench/cells.json"))["cells"] if GROUPS[group](c) and c.get("prompt")]
    rd = f"{B}/runs/{model}-cover-{group}-{n}"
    if os.path.exists(rd): sys.exit(f"{rd} exists")
    tl = []
    reset(model)
    shutil.copytree(TPL, WORK, symlinks=True, copy_function=lambda a, b: subprocess.run(["cp", "-c", a, b]))
    t0 = time.time()
    print("start:", api("/v1/panel/adopt/clean", {"dir": WORK}), flush=True)
    for _ in range(300):
        time.sleep(2)
        d = api("/v1/panel/director")
        if d.get("root"): break
        dl = (d.get("launch") or {}).get("dialog")
        if dl: api("/v1/panel/director/answer", {"option": "yes" if dl["kind"] == "trust" else "use"})
    else: sys.exit("director never connected")
    tl.append({"t": time.time(), "ev": "director_up", "secs": time.time() - t0, "dialogs_cleared": clear_dialogs()})
    for c in cells:
        owner_say(c["prompt"], tl, c["id"]); wait_idle(300, 20)
    dump(rd, t0)
    json.dump({"model": model, "n": n, "group": group, "start": t0, "end": time.time(), "cells": [c["id"] for c in cells], "timeline": tl}, open(f"{rd}/timeline.json", "w"), indent=1, default=str)
    print("done", rd, len(cells), "cells", flush=True)


if __name__ == "__main__" and len(sys.argv) > 1 and sys.argv[1] == "cover":
    cover(sys.argv[2], int(sys.argv[3]), sys.argv[4])
