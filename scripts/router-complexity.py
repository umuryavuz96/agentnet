#!/usr/bin/env python3
"""router-complexity.py: one number for how big a job is, made from the pieces of its brief and calibrated on public tasks.

  router-complexity.py estimate --brief FILE | --text TEXT [--steps 1,2] [--json]   the number for one job, every piece, and where each lands among public tasks
  router-complexity.py read  --lab DIR --out FILE [--model M] [--split S] [--workers N]   read public tasks (resumes)
  router-complexity.py fit   --lab DIR --readings FILE [--parts A,B]   weights from the public train rows; prints the config value
  router-complexity.py eval  --lab DIR --readings FILE [--weights FILE]   held-out tables: job size and pass or fail per tier
  router-complexity.py bench --map FILE --arms LOW,HIGH [--focus JOB] the paired bench jobs on their original briefs: old score, new number, pass
  router-complexity.py replay [--last 50] [--priority P]              the last logged picks: the model that ran, the pick by the hours
  router-complexity.py rates --lab DIR --readings A,B --results FILE  the failure rate per hour of each tier on the public runs; prints the config value
  router-complexity.py spectrum --lab DIR --readings A,B --out FILE   the table of public task sizes that `estimate` places a piece in

How the number is made (estimate):
1. Plain code cuts the brief into pieces: the goal (title and goal line), each line of `## Steps`, the files it names. A brief
   with no steps is one piece.
2. One call to a cheap model (`claude -p`, config complexity.reader) reads the brief and gives, for each step: minutes for a
   skilled human, new ground 1-3, ambiguity 1-3; and for the job: how hard its check is, 1-3.
3. Weights fitted on public tasks with a measured human time turn each piece into a time band on the public scale
   (0 = under 15 min, 1 = 15-60 min, 2 = 1-4 h, 3 = over 4 h): band = intercept + w x (log2 minutes, new ground, ambiguity, check,
   log2(1 + files)). A band is a factor of 4 in time, so new ground, ambiguity and the check multiply the minutes. A part
   that added nothing on the public train rows has weight 0 (`fit` prints the comparison).
4. Pieces add up: hours = sum over the steps of 7.5 min x 4^band. That sum is the number.
5. The hours pick the model (bands_of): for a job of H hours, tier t costs H x (cost_t + fail_rate_t x g x H). cost_t is the price of
   an hour of work, fail_rate_t the failures per hour on the public runs, g what a failed job costs beyond its own run. The tier
   with the lowest value wins; the limit between tier a and the next tier b is (cost_b - cost_a) / ((fail_rate_a - fail_rate_b) x g).

The weights, the rates, the costs and g live in config/model-routing.json (`complexity`), the picker's one source. `fit` and `rates`
only print them. config/complexity-public.json holds the sizes of the public tasks (numbers and public task ids, no task text).
The public tasks and the readings stay outside the repo (--lab: tasks.jsonl of the router lab). No graded job of ours is a label."""
import argparse, bisect, collections, concurrent.futures, hashlib, json, math, os, random, re, subprocess, sys, tempfile, time

HERE = os.path.dirname(os.path.abspath(__file__))
AGH = os.path.expanduser(os.environ.get("AGENTNET_HOME") or "~/.local/share/agentnet")
SHIPPED = os.path.join(HERE, "..", "config", "model-routing.json")
PUBLIC = os.path.join(HERE, "..", "config", "complexity-public.json")
EFFORTS = ("low", "medium", "high")  # the lowest tier; the lower and the upper half of every other tier's range
MAX_CHARS = 8000
FEATURES = ["log2_minutes", "new_ground", "ambiguity", "check", "log2_files"]
BAND0_MIN = 7.5  # the middle of band 0 on a log scale; each band is 4 times the one below (7.5, 30, 120, 480 min)
STEPS = re.compile(r"^#{1,6}\s+steps\b", re.I)
FILE = re.compile(r"(?:[\w.-]+/)*[\w-]+(?:\.[\w-]+)*\.(?:tsx?|jsx?|mjs|vue|pyx?|sh|md|rst|json|swift|css|scss|html|sql|ya?ml|toml|cfg|ini|c|h|cc|cpp|go|rs|java|rb|php)\b")
SYSTEM = ("You estimate the work in software and computer jobs. You get a job text and a numbered list of its pieces. "
          "For each piece, estimate the focused work a skilled human engineer who knows the tools and the codebase needs to finish that piece: "
          "finding the cause, the change, and the checks. Judge the work, not the length of the text. "
          "Split the work of the job between its pieces: never count the same work in two pieces. Follow each field's description exactly.")
SCHEMA = {"type": "object", "additionalProperties": False, "required": ["pieces", "check"], "properties": {
    "pieces": {"type": "array", "minItems": 1, "items": {"type": "object", "additionalProperties": False, "required": ["n", "minutes", "new_ground", "ambiguity"], "properties": {
        "n": {"type": "integer", "minimum": 1, "description": "The number of the piece in the list."},
        "minutes": {"type": "integer", "minimum": 1, "maximum": 6000, "description": "Minutes of focused work for a skilled human who knows the codebase. Under 15: a small change in one place. 15-60: needs some thought or a few places. 60-240: several files or real investigation. Over 240: a large build or research."},
        "new_ground": {"type": "integer", "minimum": 1, "maximum": 3, "description": "1: a known pattern, done many times. 2: some new reasoning in a known area. 3: a new design, algorithm or unknown area."},
        "ambiguity": {"type": "integer", "minimum": 1, "maximum": 3, "description": "1: the wanted result is exact. 2: the goal is clear, the way is open. 3: the goal itself is unclear or needs a decision."}}}},
    "check": {"type": "integer", "minimum": 1, "maximum": 3, "description": "How hard it is to show that the result of the whole job is right. 1: an exact test, repro or expected output is given. 2: the worker must write the tests or checks. 3: a person judges it by eye or taste, or there is no clear pass rule."}}}


def V(x): return x["value"] if isinstance(x, dict) and "value" in x else x
def shipped(): return {k: V(v) for k, v in json.load(open(SHIPPED))["complexity"].items()}


# ---------- pieces ----------
def split(md):
    """The pieces of a brief, by plain code: {goal, steps, files}. The same parts src/net/briefFacts.ts reads."""
    lines = md.split("\n"); at = next((i for i, l in enumerate(lines) if STEPS.match(l.strip())), -1); steps = []
    for l in (lines[at + 1:] if at >= 0 else []):
        if re.match(r"^#{1,6}\s", l.strip()): break
        m = re.match(r"^\s*\d+[.)]\s+(.+)$", l)
        if m: steps.append(re.sub(r"\s+", " ", re.sub(r"\*\*|__|`", "", m.group(1))).strip())
    t = re.search(r"^#\s+(.+)$", md, re.M); g = re.search(r"^\s*goal\s*:\s*(.+)$", md, re.M | re.I)
    return {"goal": " ".join(x.group(1).strip() for x in (t, g) if x), "steps": [s for s in steps if s], "files": sorted(set(FILE.findall(md)))}


# ---------- the reader: one model call ----------
def login_env(home=AGH, env=os.environ):
    """The sign-in of the call: the default account's own folder (src/runtime/claudeLogin.ts loginDir), never ~/.claude. {} when the
    caller is an agent (its env names the sign-in) or the account has no normal sign-in."""
    if env.get("CLAUDE_SECURESTORAGE_CONFIG_DIR"): return {}
    acc = os.path.join(home, "accounts"); own = os.path.join(acc, "main", "claude")
    try: kept = open(os.path.join(acc, "main", "claude-login")).read().strip()
    except OSError: return {}
    return {"CLAUDE_CONFIG_DIR": kept if kept.startswith(acc + "/") and ".." not in kept and os.path.isdir(kept) else own}


def read(text, steps, model, timeout=120):
    """One `claude -p` call. Returns ({pieces: [{n, minutes, new_ground, ambiguity}], check}, meta) or (None, meta) when the call fails."""
    plist = "\n".join(f"{i + 1}. {s}" for i, s in enumerate(steps)) if steps else "1. The whole job."
    prompt = "Job text:\n<<<\n" + text[:MAX_CHARS] + "\n>>>\n\nPieces:\n" + plist
    cmd = [os.environ.get("AGENTNET_CLAUDE_BIN") or "claude", "-p", "--model", model, "--system-prompt", SYSTEM, "--tools", "", "--strict-mcp-config", "--setting-sources", "",
           "--no-session-persistence", "--disable-slash-commands", "--output-format", "json", "--json-schema", json.dumps(SCHEMA)]
    t0 = time.time(); meta = {"model": model}
    try:
        p = subprocess.run(cmd, input=prompt, capture_output=True, text=True, cwd=tempfile.gettempdir(), timeout=timeout,
                           env={**os.environ, **login_env(), "AGENTNET_AGENT": "", "AGENTNET_URL": "", "AGENTNET_TOKEN_FILE": ""})  # the reader is no agent of the net
        d = json.loads(p.stdout); out = d.get("structured_output"); u = d.get("usage") or {}
        meta.update(ms=int((time.time() - t0) * 1000), cost_usd=d.get("total_cost_usd"), tokens_out=u.get("output_tokens"),
                    tokens_in=(u.get("input_tokens") or 0) + (u.get("cache_read_input_tokens") or 0) + (u.get("cache_creation_input_tokens") or 0))
        n = max(1, len(steps))
        if d.get("is_error") or not out or sorted(x["n"] for x in out["pieces"]) != list(range(1, n + 1)): return None, {**meta, "error": str(d.get("result"))[-200:] or "pieces do not match"}
        out["pieces"].sort(key=lambda x: x["n"]); return out, meta
    except Exception as e:
        return None, {**meta, "ms": int((time.time() - t0) * 1000), "error": repr(e)[-200:]}


# ---------- the number ----------
def piece_x(piece, check, files):
    return [math.log2(max(1, piece["minutes"])), piece["new_ground"], piece["ambiguity"], check, math.log2(1 + files)]


def band_of(w, x): return w["intercept"] + sum(w[k] * v for k, v in zip(FEATURES, x))
def minutes_of(band): return BAND0_MIN * 4 ** band


def combine(reading, parts, w, only=None):
    """The reading of one brief and the fitted weights -> {hours, band, pieces: [...]}. `only`: step numbers to sum (default all)."""
    files = len(parts["files"]); rows = []
    for p in reading["pieces"]:
        x = piece_x(p, reading["check"], files); b = band_of(w, x)
        rows.append({"n": p["n"], "text": parts["steps"][p["n"] - 1] if parts["steps"] else "the whole job", "reader_minutes": p["minutes"], "new_ground": p["new_ground"], "ambiguity": p["ambiguity"],
                     "band": round(b, 3), "minutes": round(minutes_of(b), 1), "pull": {k: round(w[k] * v, 3) for k, v in zip(FEATURES, x)}, "counted": only is None or p["n"] in only})
    total = sum(r["minutes"] for r in rows if r["counted"])
    return {"hours": round(total / 60, 2), "band": round(math.log(max(total, 1e-9) / BAND0_MIN, 4), 3), "check": reading["check"], "files": files, "goal": parts["goal"], "pieces": rows}


def cached(md, steps, cfg):
    """The reading of a text: from the cache when this text was read before (a plan and its spawn then get the same number), else
    up to 2 reader calls that share config timeout_s. Returns (reading or None, meta)."""
    key = hashlib.sha256(json.dumps([cfg["reader"], SYSTEM, SCHEMA, md[:MAX_CHARS], steps]).encode()).hexdigest()[:24]
    f = os.path.join(AGH, "data", "complexity-cache", key + ".json")
    try: return json.load(open(f)), {"model": cfg["reader"], "cached": True}
    except Exception: pass
    for n in (1, 2):
        reading, meta = read(md, steps, cfg["reader"], timeout=cfg["timeout_s"] / 2); meta["tries"] = n
        if reading is not None: break
    if reading is not None:
        try: os.makedirs(os.path.dirname(f), exist_ok=True); json.dump(reading, open(f, "w"))
        except OSError: pass
    return reading, meta


def estimate(md, cfg=None, only=None):
    """THE function: a job's text -> {hours, pieces, pick, ...}, or {error, pick} when the reader failed twice (pick is then the config default)."""
    cfg = cfg or shipped(); parts = split(md); bands = bands_of(cfg)
    reading, meta = cached(md, parts["steps"], cfg)
    if reading is None: return {"error": "reader failed: " + str(meta.get("error", "no reading")), "reader": meta, "bands": bands, "pick": cfg["default"]}
    e = combine(reading, parts, cfg["weights"], only); place(e)
    return {**e, "bands": bands, "pick": next({"tier": b["tier"], "effort": b["effort"]} for b in bands if b["max_hours"] is None or e["hours"] <= b["max_hours"]), "reader": meta, "reading": reading}


# ---- the hours pick the model ----
def bands_of(cfg):
    """Hour bands [{max_hours, tier, effort}] from the one cost formula (tiers: small, medium, big, top; config keys by tier). A job of H hours on tier t costs H x (cost_t + fail_rate_t x g x H):
    the price of the run plus the failures expected in H hours times what a failure costs (g x H). The cheapest tier wins, so the limit
    between tier a and the next tier b is (cost_b - cost_a) / ((fail_rate_a - fail_rate_b) x g). A tier with no rate has no band.
    Effort has no public data. The rule: the lowest tier runs at EFFORTS[0]; every other tier's range is cut at its middle on the log
    scale, EFFORTS[1] below and EFFORTS[2] above; the top range has no end, so it takes the width of the range below it."""
    g = cfg["fail_cost"][cfg["priority"]]; rate, cost = cfg["fail_rate"], cfg["cost"]
    tiers = sorted((m for m in rate if m in cost), key=lambda m: cost[m])
    cuts = [(cost[b] - cost[a]) / ((rate[a] - rate[b]) * g) for a, b in zip(tiers, tiers[1:])]
    assert len(tiers) >= 2 and all(c > 0 for c in cuts) and cuts == sorted(cuts), "complexity: every dearer tier needs a lower fail_rate, and the limits must go up"
    out = [{"max_hours": round(cuts[0], 2), "tier": tiers[0], "effort": EFFORTS[0]}]; width = 4.0
    for i, m in enumerate(tiers[1:]):
        lo, hi = cuts[i], cuts[i + 1] if i + 1 < len(cuts) else None
        if hi is not None: width = hi / lo
        out += [{"max_hours": round(lo * math.sqrt(width), 2), "tier": m, "effort": EFFORTS[1]}, {"max_hours": hi and round(hi, 2), "tier": m, "effort": EFFORTS[2]}]
    return out


# ---- where a piece lands among the public tasks ----
TIME_BANDS = ((15, "under 15 min"), (60, "15-60 min"), (240, "1-4 h"), (float("inf"), "over 4 h"))
LEGEND = ("Percentile: the share of public tasks with a human time label that the reader puts at or under this size, read with the same reader and the same weights. "
          "A public task is one piece of work and a job is a sum of steps: read a step's percentile as its place among public tasks, and the job's percentile as "
          "'larger than this share of single public tasks'. A job above the largest public task shows 100. The examples are public tasks the reader puts at about "
          "this size; the label after each is its human time from the source, which can differ. This table is display only: the hours pick the model.")


def place(e, table=None):
    """Adds to every piece and to the job: time_band, pct (percentile among the public tasks) and like (2 public tasks of about that size)."""
    try: table = table or json.load(open(PUBLIC))
    except Exception: return e
    sizes = table["sizes"]; mins = [s[0] for s in sizes]; cum = []; n = 0
    for s in sizes: n += s[1]; cum.append(n)
    def at(minutes):
        i = bisect.bisect_right(mins, minutes + 1e-9); near = min(range(len(mins)), key=lambda k: abs(math.log(mins[k] / max(minutes, 1e-9))))
        return {"time_band": next(l for m, l in TIME_BANDS if minutes < m), "pct": round(100 * (cum[i - 1] if i else 0) / n), "like": [f"{src}: {tid} ({label})" for src, tid, label in sizes[near][2]]}
    for r in e["pieces"]: r.update(at(r["minutes"]))
    e.update(at(e["hours"] * 60)); e["public_tasks"] = n; e["legend"] = LEGEND
    return e


def explain(e, w):
    print(f"goal: {e['goal'] or '(none)'}\nfiles named: {e['files']}   check: {e['check']} of 3   reader: {e['reader'].get('model')}, " + ("from the cache" if e["reader"].get("cached") else
          f"{e['reader'].get('ms')} ms, {e['reader'].get('tokens_in')} tokens in, {e['reader'].get('tokens_out')} out, USD {e['reader'].get('cost_usd')}, try {e['reader'].get('tries')}"))
    print("\n| piece | reader minutes | new ground | ambiguity | band on the public scale | minutes | share | time band | percentile | public tasks of about this size |\n|---|---|---|---|---|---|---|---|---|---|")
    tot = sum(r["minutes"] for r in e["pieces"] if r["counted"]) or 1
    for r in e["pieces"]:
        share = f"{r['minutes'] / tot:.0%}" if r["counted"] else "not counted"
        print(f"| {r['n']}. {r['text'][:90]} | {r['reader_minutes']} | {r['new_ground']} | {r['ambiguity']} | {r['band']:.2f} | {r['minutes']:.0f} | {share} | {r.get('time_band', '-')} | {r.get('pct', '-')} | {'; '.join(r.get('like', [])) or '-'} |")
    print("\nweights: band = " + f"{w['intercept']:+.3f} " + " ".join(f"{w[k]:+.3f} x {k}" for k in FEATURES))
    print(f"job complexity = {e['hours']:.2f} h (the sum of the counted pieces; band {e['band']:.2f}); time band {e.get('time_band', '-')}; percentile {e.get('pct', '-')} of {e.get('public_tasks', 0)} public tasks; about this size: {'; '.join(e.get('like', [])) or '-'}")
    print("limits: " + ", ".join(f"{b['tier']}/{b['effort']} " + ("above" if b["max_hours"] is None else f"to {b['max_hours']:g} h") for b in e["bands"]) + f"   pick: tier={e['pick']['tier']} effort={e['pick']['effort']}")
    if "pct" in e: print("\n" + LEGEND)


# ---------- the public set ----------
def tasks(lab): return [json.loads(l) for l in open(os.path.join(lab, "data", "tasks.jsonl"))]
def timed(t): return t.get("diff_band") is not None and t.get("text_kind") == "full" and t.get("diff_source") != "price_rule"  # a human time, not a price


def read_cmd(a):
    done = {json.loads(l)["uid"] for l in open(a.out)} if os.path.exists(a.out) else set()
    rows = [t for t in tasks(a.lab) if t.get("diff_band") is not None and t.get("text_kind") == "full" and (not a.split or t["split"] == a.split)
            and (a.all_sources or timed(t)) and t["uid"] not in done][: a.limit]
    print(f"{len(rows)} tasks to read with {a.model}, {len(done)} done", file=sys.stderr)
    with concurrent.futures.ThreadPoolExecutor(a.workers) as ex, open(a.out, "a") as fh:
        for t, (r, meta) in zip(rows, ex.map(lambda t: read(t["text"], [], a.model), rows)):
            if r is None: print(f"FAIL {t['uid']}: {meta.get('error')}", file=sys.stderr); continue
            fh.write(json.dumps({"uid": t["uid"], "reading": r, **meta}) + "\n"); fh.flush()


def solve(A, b):
    n = len(A); M = [r[:] + [v] for r, v in zip(A, b)]
    for c in range(n):
        p = max(range(c, n), key=lambda r: abs(M[r][c])); M[c], M[p] = M[p], M[c]
        for r in range(n):
            if r != c and M[c][c]:
                f = M[r][c] / M[c][c]; M[r] = [x - f * y for x, y in zip(M[r], M[c])]
    return [M[i][n] / M[i][i] if M[i][i] else 0.0 for i in range(n)]


def fit_rows(rows, parts=FEATURES):
    """Least squares of the band on the features, one intercept per source so that a weight means size inside a source.
    The shipped intercept is the row-weighted mean of the source intercepts. rows: [(source, x, band)]. A part not in `parts` gets weight 0."""
    srcs = sorted({s for s, _, _ in rows}); y = [b for _, _, b in rows]
    X = [[v if f in parts else 0.0 for f, v in zip(FEATURES, x)] + [1.0 if s == k else 0.0 for k in srcs] for s, x, _ in rows]
    d = len(X[0]); A = [[sum(r[i] * r[j] for r in X) + (1e-6 if i == j else 0) for j in range(d)] for i in range(d)]
    beta = solve(A, [sum(r[i] * t for r, t in zip(X, y)) for i in range(d)])
    n = collections.Counter(s for s, _, _ in rows); k = len(FEATURES)
    return {"intercept": round(sum(beta[k + i] * n[s] for i, s in enumerate(srcs)) / len(rows), 4), **{f: round(v, 4) for f, v in zip(FEATURES, beta[:k])}}, dict(zip(srcs, beta[k:]))


def joined(a, split=None):
    R = {}
    for l in open(a.readings):
        o = json.loads(l); R[o["uid"]] = o
    out = []
    for t in tasks(a.lab):
        if t["uid"] in R and t.get("diff_band") is not None and (split is None or t["split"] == split):
            x = piece_x(R[t["uid"]]["reading"]["pieces"][0], R[t["uid"]]["reading"]["check"], len(set(FILE.findall(t["text"]))))
            out.append({**t, "x": x, "meta": R[t["uid"]]})
    return out


def rank(v):
    o = sorted(range(len(v)), key=lambda i: v[i]); r = [0.0] * len(v); i = 0
    while i < len(o):
        j = i
        while j + 1 < len(o) and v[o[j + 1]] == v[o[i]]: j += 1
        for k in range(i, j + 1): r[o[k]] = (i + j) / 2 + 1
        i = j + 1
    return r


def spearman(a, b):
    if len(a) < 3: return float("nan")
    ra, rb = rank(a), rank(b); ma, mb = sum(ra) / len(ra), sum(rb) / len(rb)
    den = math.sqrt(sum((x - ma) ** 2 for x in ra) * sum((y - mb) ** 2 for y in rb))
    return sum((x - ma) * (y - mb) for x, y in zip(ra, rb)) / den if den else float("nan")


def auc(score, fail):
    pos = [s for s, f in zip(score, fail) if f]; neg = [s for s, f in zip(score, fail) if not f]
    return sum((p > q) + 0.5 * (p == q) for p in pos for q in neg) / (len(pos) * len(neg)) if pos and neg else float("nan")


def boot(fn, n, reps=1000, seed=7):
    rng = random.Random(seed); vals = sorted(v for v in (fn([rng.randrange(n) for _ in range(n)]) for _ in range(reps)) if v == v)
    return (vals[int(0.025 * len(vals))], vals[int(0.975 * len(vals)) - 1]) if vals else (float("nan"), float("nan"))


def cv_cmd(rows, parts=FEATURES, folds=5):
    """Train rows only: each row scored with weights from the other folds. Used to choose between reader variants."""
    pred = {}
    for k in range(folds):
        f = lambda t: int(hashlib.sha256(("cv:" + t["uid"]).encode()).hexdigest()[:8], 16) % folds
        w, _ = fit_rows([(t["source"], t["x"], t["diff_band"]) for t in rows if f(t) != k and timed(t)], parts)
        for t in rows:
            if f(t) == k: pred[t["uid"]] = band_of(w, t["x"])
    return pred


def fit_cmd(a):
    rows = [t for t in joined(a, "train")]; fitr = [t for t in rows if timed(t)]
    parts = a.parts.split(",") if a.parts else FEATURES
    w, per_src = fit_rows([(t["source"], t["x"], t["diff_band"]) for t in fitr], parts)
    print(f"fit on {len(fitr)} public train rows with a human time: " + ", ".join(f"{s} {c}" for s, c in sorted(collections.Counter(t['source'] for t in fitr).items())))
    pred = cv_cmd(rows, parts)
    print("\n## Train rows, 5-fold CV: rank correlation with the band inside each source\n| source | n | new number | reader minutes alone |\n|---|---|---|---|")
    for s in sorted({t["source"] for t in rows}):
        g = [t for t in rows if t["source"] == s]
        print(f"| {s} | {len(g)} | {spearman([pred[t['uid']] for t in g], [t['diff_band'] for t in g]):+.3f} | {spearman([t['x'][0] for t in g], [t['diff_band'] for t in g]):+.3f} |")
    g = [t for t in rows if timed(t)]; cen = lambda vals: [v - sum(vals) / len(vals) for v in vals]
    pooled = lambda val: spearman(sum((cen([val(t) for t in g if t["source"] == s]) for s in sorted({t["source"] for t in g})), []), sum((cen([t["diff_band"] for t in g if t["source"] == s]) for s in sorted({t["source"] for t in g})), []))
    print(f"pooled inside the timed sources (values centred per source): new number {pooled(lambda t: pred[t['uid']]):+.3f}, reader minutes alone {pooled(lambda t: t['x'][0]):+.3f}")
    print("\n## Which parts help? Pooled 5-fold CV rank correlation on train rows for each set of parts (--parts picks the set)\n| parts | pooled |\n|---|---|")
    for ps in [FEATURES[:1]] + [[FEATURES[0], f] for f in FEATURES[1:]] + [FEATURES]:
        pr = cv_cmd(rows, ps); print(f"| {' + '.join(ps)} | {pooled(lambda t: pr[t['uid']]):+.3f} |")
    sd = lambda i: math.sqrt(sum((t["x"][i] - sum(u["x"][i] for u in fitr) / len(fitr)) ** 2 for t in fitr) / len(fitr))
    print("\n## Weights (band per unit; in brackets: band per standard deviation of the part, so the parts compare)\n| part | weight | per sd | factor on the minutes per unit |\n|---|---|---|---|")
    for i, k in enumerate(FEATURES): print(f"| {k} | {w[k]:+.4f} | {w[k] * sd(i):+.3f} | x{4 ** w[k]:.2f} |")
    print(f"| intercept | {w['intercept']:+.4f} | | per source: " + ", ".join(f"{s} {v:+.2f}" for s, v in per_src.items()) + " |")
    ms = sorted(t["meta"]["ms"] for t in rows); c = [t["meta"]["cost_usd"] for t in rows if t["meta"].get("cost_usd")]
    print(f"\nreader calls: {len(rows)}, p50 {ms[len(ms) // 2]} ms, p95 {ms[int(len(ms) * 0.95)]} ms, mean USD {sum(c) / max(1, len(c)):.5f}, "
          f"mean tokens in {sum(t['meta'].get('tokens_in') or 0 for t in rows) / len(rows):.0f}, out {sum(t['meta'].get('tokens_out') or 0 for t in rows) / len(rows):.0f}")
    print("\nconfig value for complexity.weights:\n" + json.dumps(w))


def eval_cmd(a):
    w = json.load(open(a.weights)) if a.weights else shipped()["weights"]
    rows = joined(a, "heldout")
    rub = {json.loads(l)["uid"]: json.loads(l)["score"] for l in open(os.path.join(a.lab, "decide", "rubric.jsonl"))}
    form = {}
    for l in open(os.path.join(a.lab, "fields", "fields.jsonl")):
        o = json.loads(l)
        if o.get("fields") and o["extractor"] == "haiku": form[o["uid"]] = o["fields"]["time_band"]
    cols = [("new number", lambda t: band_of(w, t["x"])), ("old score", lambda t: rub.get(t["uid"], 0)), ("text length", lambda t: len(t["text"])), ("lab form time band (Haiku)", lambda t: form.get(t["uid"], 0))]
    print(f"weights: {json.dumps(w)}\n\n## Job size, public held-out rows: rank correlation with the human-time band inside each source [95% interval]\n| source | n | " + " | ".join(c for c, _ in cols) + " |\n|---|---|" + "---|" * len(cols))
    for s in sorted({t["source"] for t in rows}):
        g = [t for t in rows if t["source"] == s]; y = [t["diff_band"] for t in g]; cells = []
        for _, fn in cols:
            v = [fn(t) for t in g]; lo, hi = boot(lambda ix: spearman([v[i] for i in ix], [y[i] for i in ix]), len(g))
            cells.append(f"{spearman(v, y):+.3f} [{lo:+.2f}, {hi:+.2f}]")
        print(f"| {s}{'' if timed(g[0]) else ' (label = price, not fitted)'} | {len(g)} | " + " | ".join(cells) + " |")
    g = [t for t in rows if timed(t)]; srcs = sorted({t["source"] for t in g})
    def pooled(fn, ix=None):
        xs, ys = [], []
        for s in srcs:
            sub = [t for t in (g if ix is None else [g[i] for i in ix]) if t["source"] == s]
            if not sub: continue
            v = [fn(t) for t in sub]; y = [t["diff_band"] for t in sub]
            xs += [x - sum(v) / len(v) for x in v]; ys += [x - sum(y) / len(y) for x in y]
        return spearman(xs, ys)
    cells = []
    for _, fn in cols:
        lo, hi = boot(lambda ix: pooled(fn, ix), len(g)); cells.append(f"{pooled(fn):+.3f} [{lo:+.2f}, {hi:+.2f}]")
    print(f"| all timed sources, centred per source | {len(g)} | " + " | ".join(cells) + " |")
    lo, hi = boot(lambda ix: pooled(cols[0][1], ix) - pooled(cols[1][1], ix), len(g)); print(f"\nnew number minus old score, pooled: {pooled(cols[0][1]) - pooled(cols[1][1]):+.3f} [{lo:+.2f}, {hi:+.2f}]  (a coin gives 0.00)")
    # pass or fail per tier: only rows that carry a pass value for the tier
    tiers = [c for c in a.tiers.split(",") if any(t.get("pass_" + c) is not None for t in rows)]
    print("\n## Pass or fail per tier, public held-out rows: AUC = the chance that a failed task has a higher number than a passed one (a coin = 0.50) [95% interval]\n| tier | n | failed | " + " | ".join(c for c, _ in cols) + " | human-time band (the true label) |\n|---|---|---|" + "---|" * (len(cols) + 1))
    for c in tiers:
        g2 = [t for t in rows if t.get("pass_" + c) is not None]; fail = [1 - int(t["pass_" + c]) for t in g2]; cells = []
        for _, fn in cols + [("band", lambda t: t["diff_band"])]:
            v = [fn(t) for t in g2]; lo, hi = boot(lambda ix: auc([v[i] for i in ix], [fail[i] for i in ix]), len(g2))
            cells.append(f"{auc(v, fail):.3f} [{lo:.2f}, {hi:.2f}]")
        print(f"| {c} | {len(g2)} | {sum(fail)} | " + " | ".join(cells) + " |")
    # the number as pass chance per tier: held-out rows in thirds of the new number
    if tiers:
        g2 = sorted((t for t in rows if all(t.get("pass_" + c) is not None for c in tiers)), key=lambda t: band_of(w, t["x"])); n = len(g2)
        print("\n## Pass rate per tier by thirds of the new number (held-out rows with a pass value for every tier)\n| third | n | estimated minutes (range) | " + " | ".join(tiers) + " |\n|---|---|---|" + "---|" * len(tiers))
        for i, name in enumerate(["low", "middle", "high"]):
            sub = g2[n * i // 3: n * (i + 1) // 3]; mm = [minutes_of(band_of(w, t["x"])) for t in sub]
            print(f"| {name} | {len(sub)} | {min(mm):.0f}-{max(mm):.0f} | " + " | ".join(f"{sum(int(t['pass_' + c]) for t in sub) / len(sub):.0%}" for c in tiers) + " |")
        if a.results:
            cost = {(o["uid"], o["model"]): o for o in map(json.loads, open(a.results))}
            print("\n## Cost per passed task per tier by thirds of the new number (USD of the public run; total cost of the third / its passed tasks)\n| third | " + " | ".join(tiers) + " | cheapest per passed task |\n|---|" + "---|" * (len(tiers) + 1))
            for i, name in enumerate(["low", "middle", "high"]):
                sub = g2[n * i // 3: n * (i + 1) // 3]; per = {}
                for c in tiers:
                    rs = [cost[(t["uid"], c)] for t in sub if (t["uid"], c) in cost]; ps = sum(o["pass"] for o in rs)
                    per[c] = sum(o["cost_usd"] for o in rs) / ps if ps else float("inf")
                print(f"| {name} | " + " | ".join(f"{per[c]:.2f}" for c in tiers) + f" | {min(per, key=per.get)} |")


# ---------- the local tests (private briefs: every file they read or write stays outside the repo) ----------
def cached_read(store, key, text, steps, model):
    if key not in store:
        r, meta = read(text, steps, model)
        if r is None: raise SystemExit(f"reader failed for {key}: {meta.get('error')}")
        store[key] = {"reading": r, "meta": meta}
    return store[key]


def split_cost(jobs, num):
    """The cut on the number with the lowest summed cost per passed job (the rule of router-fit.py, on two groups): the lower model
    keeps the jobs at or under the cut. A group's cost per passed job = its total cost / its passed jobs. jobs: [{lo: (pass, usd), hi: (pass, usd)}]."""
    order = sorted(jobs, key=num); out = []
    def group(js, arm):
        if not js: return 0.0
        passed = sum(j[arm][0] for j in js); return float("inf") if not passed else len(js) * sum(j[arm][1] for j in js) / passed
    for i in range(len(order) + 1):
        if 0 < i < len(order) and num(order[i - 1]) == num(order[i]): continue  # no cut between equal numbers
        out.append((group(order[:i], "lo") + group(order[i:], "hi"), num(order[i - 1]) if i else None, num(order[i]) if i < len(order) else None, i))
    return out


def bench_cmd(a):
    cfg = shipped(); w = json.load(open(a.weights)) if a.weights else cfg["weights"]; model = a.model or cfg["reader"]
    m = json.load(open(a.map))["jobs"]; store = json.load(open(a.save)) if os.path.exists(a.save) else {}
    cells = collections.defaultdict(dict)
    for r in json.load(open(a.rows))["rows"]: cells[r["job"]][r["model"]] = r
    out = []
    for job, v in m.items():
        c = cells[job]; lo, hi = c[a.arms[0]], c[a.arms[1]]
        e = {"job": job, "old_brief": lo.get("brief_score"), "old_task": lo["score"], "lo": (lo["pass"], lo["cost_usd"]), "hi": (hi["pass"], hi["cost_usd"])}
        pt = open(v["prompt"]).read(); pr = cached_read(store, f"prompt:{job}#0", pt, [], model)
        e["task"] = combine(pr["reading"], {"steps": [], "files": split(pt)["files"], "goal": ""}, w)["hours"]
        if v["brief"]:
            md = open(v["brief"]).read(); parts = split(md)
            reads = [cached_read(store, f"brief:{os.path.basename(v['brief'])}#{i}", md, parts["steps"], model) for i in range(a.reads)]
            e["reads"] = [combine(r["reading"], parts, w, set(v["steps"]))["hours"] for r in reads]
            e["whole"] = combine(reads[0]["reading"], parts, w)["hours"]; e["steps"] = f"{','.join(map(str, v['steps']))} of {len(parts['steps'])}"
        else:
            e["reads"] = [e["task"]] * a.reads; e["whole"] = None; e["steps"] = "no brief: task text"
        e["new"] = e["reads"][0]; e["median"] = sorted(e["reads"])[len(e["reads"]) // 2]; out.append(e)
        json.dump(store, open(a.save, "w"))
    P = lambda t: "pass" if t[0] else "FAIL"
    print(f"reader {model}, weights {json.dumps(w)}\n\n## The 13 bench jobs (sorted by the new number)\n| job | brief steps counted | old score (brief) | old score (task text) | NEW hours (read 1) | reads 1-{a.reads} | whole brief h | task text h | {a.arms[0]} | USD | {a.arms[1]} | USD |\n|---|---|---|---|---|---|---|---|---|---|---|---|")
    for e in sorted(out, key=lambda e: e["new"]):
        print(f"| {e['job']} | {e['steps']} | {e['old_brief'] if e['old_brief'] is not None else '-'} | {e['old_task']} | {e['new']:.2f} | {' / '.join(f'{x:.2f}' for x in e['reads'])} | {e['whole'] if e['whole'] is not None else '-'} | {e['task']:.2f} | {P(e['lo'])} | {e['lo'][1]:.2f} | {P(e['hi'])} | {e['hi'][1]:.2f} |")
    print(f"\n## Does the number put the failed jobs above the passed ones? AUC (a coin = 0.50; 1.00 = every failed job above every passed job)\n| number | jobs | AUC {a.arms[0]} failed | AUC {a.arms[1]} failed |\n|---|---|---|---|")
    def line(name, fn, js):
        js = [e for e in js if fn(e) is not None]
        print(f"| {name} | {len(js)} | {auc([fn(e) for e in js], [1 - e['lo'][0] for e in js]):.3f} | {auc([fn(e) for e in js], [1 - e['hi'][0] for e in js]):.3f} |")
    wb = [e for e in out if e["old_brief"] is not None]
    line("old score on the brief", lambda e: e["old_brief"], out); line("NEW hours, brief steps counted, read 1 (same jobs)", lambda e: e["new"], wb)
    line("NEW hours, read 1, all 13 (r3 from its task text)", lambda e: e["new"], out)
    for i in range(1, a.reads): line(f"NEW hours, read {i + 1}, all 13", lambda e: e["reads"][i], out)
    line(f"NEW hours, median of {a.reads} reads, all 13", lambda e: e["median"], out); line("NEW hours on the whole brief", lambda e: e["whole"], out)
    line("old score on the task text", lambda e: e["old_task"], out); line("NEW hours on the task text", lambda e: e["task"], out)
    npass, nfail = sum(e["lo"][0] for e in out), sum(1 - e["lo"][0] for e in out)
    print(f"Noise: with {nfail} failed and {npass} passed, one AUC moves by about +/- {math.sqrt((nfail + npass + 1) / (12 * nfail * npass)):.2f} by chance (1 standard error).")
    for name, fn in (("old score on the brief", lambda e: e["old_brief"]), ("NEW hours (read 1)", lambda e: e["new"])) if a.focus else ():
        r6 = next(e for e in out if e["job"] == a.focus); ok = [e for e in out if e["lo"][0] and fn(e) is not None]
        print(f"{a.focus} by {name}: above {sum(fn(r6) > fn(e) for e in ok)}, equal to {sum(fn(r6) == fn(e) for e in ok)}, below {sum(fn(r6) < fn(e) for e in ok)} of the {len(ok)} jobs {a.arms[0]} passed")
    print(f"\n## Where the limit between {a.arms[0]} and {a.arms[1]} would sit: summed cost per passed job for every cut on the new number (read 1)\n| {a.arms[0]} keeps jobs up to | {a.arms[1]} from | USD for the 13 jobs |\n|---|---|---|")
    cuts = split_cost(out, lambda e: e["new"])
    for tot, below, above, _ in cuts:
        print(f"| {'none' if below is None else f'{below:.2f} h'} | {'none' if above is None else f'{above:.2f} h'} | {'no pass in a group' if tot == float('inf') else f'{tot:.2f}'} |")
    best = min(cuts); print(f"lowest: {a.arms[0]} up to {best[1]} h, {a.arms[1]} from {best[2]} h (USD {best[0]:.2f})")
    ms = [x["meta"]["ms"] for k, x in store.items() if k.startswith("brief:")]; c = [x["meta"].get("cost_usd") or 0 for k, x in store.items() if k.startswith("brief:")]
    if ms: print(f"\nreader on the briefs: {len(ms)} calls, median {sorted(ms)[len(ms) // 2]} ms, max {max(ms)} ms, mean USD {sum(c) / len(c):.5f}, mean tokens in {sum(x['meta'].get('tokens_in') or 0 for k, x in store.items() if k.startswith('brief:')) / len(ms):.0f}, out {sum(x['meta'].get('tokens_out') or 0 for k, x in store.items() if k.startswith('brief:')) / len(ms):.0f}")


def replay_cmd(a):
    """The last N logged picks: the model the router of that day chose, the model the hours choose now, and the cost of both.
    Cost = hours x the config cost of the model, summed over the picks with a number; a pick whose model has no cost in the config counts apart."""
    import sqlite3
    cfg = shipped(); order = ["small", "medium", "big", "top"]
    old_tier = {"haiku": "small", "sonnet": "medium", "opus": "big", "fable": "top"}  # a log line from before the tiers names the old alias
    store = json.load(open(a.save)) if os.path.exists(a.save) else {}
    rows = [json.loads(l) for l in open(a.log or os.path.join(AGH, "logs", "model-routing.jsonl")) if l.strip()][-a.last:]
    net = sqlite3.connect(f"file:{os.path.join(AGH, 'data', 'agentnet.db')}?mode=ro", uri=True)
    agents = list(net.execute("select id, job, spawned_at, goal from agents")); status = {r[0]: json.loads(r[1]) for r in net.execute("select agent_id, json from agent_status")}
    res = []
    for r in rows:
        ts = time.mktime(time.strptime(r["ts"][:19], "%Y-%m-%dT%H:%M:%S")) * 1000
        near = [x for x in agents if x[1] == r["job"] and r["job"] and -5000 <= x[2] - ts < 120_000]
        ag = min(near, key=lambda x: abs(x[2] - ts)) if near else None
        brief = next((j.get("brief") for j in status.get(ag[0], {}).get("jobs", []) if j.get("brief")), None) if ag else None
        if brief and os.path.exists(os.path.expanduser(brief)): md = open(os.path.expanduser(brief)).read(); src = "brief"
        else: md = f"# {r['job']}\n\nGoal: {ag[3] if ag and ag[3] else ''}\n"; src = "job text"
        parts = split(md); key = "replay:" + hashlib.sha256(md.encode()).hexdigest()[:16]
        e = combine(cached_read(store, key, md, parts["steps"], cfg["reader"])["reading"], parts, cfg["weights"]); json.dump(store, open(a.save, "w"))
        res.append({"r": r, "hours": e["hours"], "steps": len(e["pieces"]), "src": src, "old": r.get("routed_tier") or old_tier.get(r.get("routed") or r["model"], r.get("routed") or r["model"])})
    def run(priority):
        bands = bands_of({**cfg, "priority": priority}); out = []
        for x in res: out.append(next(b for b in bands if b["max_hours"] is None or x["hours"] <= b["max_hours"]))
        return bands, out
    bands, new = run(a.priority)
    print(f"priority {a.priority}: " + ", ".join(f"{b['tier']}/{b['effort']} " + ("above" if b["max_hours"] is None else f"to {b['max_hours']:g} h") for b in bands))
    print("\n| time | role | read from | steps | hours | router of that day | pick by the hours | ran on | note |\n|---|---|---|---|---|---|---|---|---|")
    for x, n in zip(res, new):
        r = x["r"]; d = order.index(n["tier"]) - order.index(x["old"]) if x["old"] in order else 0
        print(f"| {r['ts'][5:16]} | {r['inputs']['role']} | {x['src']} | {x['steps']} | {x['hours']:.2f} | {x['old']} | {n['tier']}/{n['effort']}{' up' if d > 0 else ' down' if d < 0 else ''} | {r['model']}/{r['effort']} | {'named: ' + r['inputs']['explicit'] if r['inputs'].get('explicit') else ''} |")
    hs = sorted(x["hours"] for x in res); q = lambda p: hs[min(len(hs) - 1, int(p * len(hs)))]
    print(f"\n{len(res)} picks. hours: min {hs[0]:.2f}, quarter {q(.25):.2f}, median {q(.5):.2f}, three quarters {q(.75):.2f}, max {hs[-1]:.2f}")
    priced = [x for x in res if x["old"] in cfg["cost"]]; old_cost = sum(cfg["cost"][x["old"]] * x["hours"] for x in priced)
    print(f"cost of the router of that day on the {len(priced)} picks whose model has a cost in the config: {old_cost:.1f} (hours x cost of the model; {len(res) - len(priced)} picks apart)")
    print("\n| priority | g | limits | model moves up | down | same | picks per model | cost | against that day |\n|---|---|---|---|---|---|---|---|---|")
    for p in cfg["fail_cost"]:
        bands, new = run(p); d = [order.index(n["tier"]) - order.index(x["old"]) for x, n in zip(res, new) if x["old"] in order]
        cost = sum(cfg["cost"][n["tier"]] * x["hours"] for x, n in zip(res, new) if x["old"] in cfg["cost"])
        lim = " / ".join(f"{b['max_hours']:g}" for b in bands if b["max_hours"] is not None and b["effort"] != EFFORTS[1])
        print(f"| {p} | {cfg['fail_cost'][p]:g} | {lim} h | {sum(v > 0 for v in d)} | {sum(v < 0 for v in d)} | {sum(v == 0 for v in d)} | {dict(collections.Counter(n['tier'] for n in new))} | {cost:.1f} | {cost / old_cost - 1:+.0%} |")
    if a.neutral:
        lo, hi = 0.05, 200.0
        for _ in range(60):
            g = math.sqrt(lo * hi); bands = bands_of({**cfg, "priority": "x", "fail_cost": {"x": g}})
            c = sum(cfg["cost"][next(b for b in bands if b["max_hours"] is None or x["hours"] <= b["max_hours"])["tier"]] * x["hours"] for x in priced)
            lo, hi = (g, hi) if c < old_cost else (lo, g)
        print(f"\ng with the cost of that day: {hi:.2f} (a higher g moves jobs to stronger models)")


def tier_runs(a):
    """[(hours, {tier: (pass, usd)})] for the public tasks that have a reading and a paired run on every tier."""
    w = shipped()["weights"]; R = {}; C = collections.defaultdict(dict)
    for f in a.readings.split(","):
        for l in open(f): o = json.loads(l); R[o["uid"]] = o["reading"]
    for l in open(a.results): o = json.loads(l); C[o["uid"]][o["model"]] = (o["pass"], o["cost_usd"])
    tiers = a.tiers.split(",")
    return tiers, [(minutes_of(band_of(w, piece_x(r["pieces"][0], r["check"], 0))) / 60, C[u]) for u, r in R.items() if all(t in C.get(u, {}) for t in tiers)]


def rates_cmd(a):
    """The failure rate per hour of each tier on the public runs: pass chance = exp(-rate x hours), the rate by maximum likelihood."""
    tiers, rows = tier_runs(a); names = a.names.split(",")
    def nll(t, rate): return -sum(math.log(max(1e-9, math.exp(-rate * h) if c[t][0] else 1 - math.exp(-rate * h))) for h, c in rows)
    rate = {t: min((x / 100 for x in range(1, 400)), key=lambda r: nll(t, r)) for t in tiers}
    print(f"{len(rows)} public tasks with a reading and a run on every tier; hours {min(h for h, _ in rows):.2f} to {max(h for h, _ in rows):.2f}\n")
    print("| tier | failure rate per hour | passed | mean USD per run |\n|---|---|---|---|")
    for t in tiers: print(f"| {t} | {rate[t]:.2f} | {sum(c[t][0] for _, c in rows) / len(rows):.0%} | {sum(c[t][1] for _, c in rows) / len(rows):.2f} |")
    rows.sort(key=lambda x: x[0]); n = len(rows); k = a.bins
    print(f"\n## The rate against the runs, {k} bins of equal count: passed (the rate's value), and the stated formula cost(t) + (1 - p(t)) x cost(next tier) in USD\n| bin | hours | " + " | ".join(f"{t} passed | E" for t in tiers) + " | cheapest |\n|---|---|" + "---|---|" * len(tiers) + "---|")
    for i in range(k):
        sub = rows[n * i // k: n * (i + 1) // k]; hm = sum(h for h, _ in sub) / len(sub); P = {t: sum(c[t][0] for _, c in sub) / len(sub) for t in tiers}; K = {t: sum(c[t][1] for _, c in sub) / len(sub) for t in tiers}
        E = {t: K[t] + (1 - P[t]) * K[tiers[min(j + 1, len(tiers) - 1)]] for j, t in enumerate(tiers)}
        print(f"| {i + 1} | {sub[0][0]:.2f}-{sub[-1][0]:.2f} | " + " | ".join(f"{P[t]:.0%} ({math.exp(-rate[t] * hm):.0%}) | {E[t]:.2f}" for t in tiers) + f" | {min(E, key=E.get)} |")
    print("\nconfig value for complexity.fail_rate:\n" + json.dumps({nm: rate[t] for nm, t in zip(names, tiers)}))


def spectrum_cmd(a):
    """config/complexity-public.json: for every size the reader gives a public task with a human time label, how many tasks have it and 2 of them."""
    w = shipped()["weights"]; T = {t["uid"]: t for t in tasks(a.lab) if timed(t)}; by = collections.defaultdict(list)
    for f in a.readings.split(","):
        for l in open(f):
            o = json.loads(l); t = T.get(o["uid"])
            if t: by[round(minutes_of(band_of(w, piece_x(o["reading"]["pieces"][0], o["reading"]["check"], 0))), 1)].append(t)
    def two(m, ts):  # tasks whose own label agrees with the size come first; then one per source
        ts = sorted(ts, key=lambda t: (abs(t["diff_band"] - math.log(m / BAND0_MIN, 4)), hashlib.sha256(t["uid"].encode()).hexdigest())); out = ts[:1]
        return [[t["source"], t["id"], t["diff_raw"]] for t in out + [next((t for t in ts[1:] if t["source"] != out[0]["source"]), ts[1] if len(ts) > 1 else None)] if t]
    n = sum(map(len, by.values()))
    json.dump({"about": "Sizes of public tasks with a human time label, as the reader of scripts/router-complexity.py estimates them with complexity.weights. Display only (estimate places each piece here). Rebuild: router-complexity.py spectrum.",
               "tasks": n, "sources": dict(sorted(collections.Counter(t["source"] for ts in by.values() for t in ts).items())),
               "sizes_are": "[estimated minutes, tasks with this estimate, [[source, public task id, human time label of the source], ...]]",
               "sizes": [[m, len(ts), two(m, ts)] for m, ts in sorted(by.items())]}, open(a.out, "w"), indent=1)
    print(f"wrote {a.out}: {n} tasks, {len(by)} sizes")


def main():
    p = argparse.ArgumentParser(prog="router-complexity.py", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    e = sub.add_parser("estimate"); g = e.add_mutually_exclusive_group(required=True); g.add_argument("--brief"); g.add_argument("--text", help="a job with no brief: its job and goal text, read as one piece")
    e.add_argument("--steps", default=""); e.add_argument("--json", action="store_true")
    e.add_argument("--cfg", help="the complexity block as plain JSON values (the picker passes its merged config)")
    for name in ("read", "fit", "eval"):
        q = sub.add_parser(name); q.add_argument("--lab", required=True, help="the router lab folder (data/tasks.jsonl)")
        q.add_argument("--readings"); q.add_argument("--out"); q.add_argument("--model", default="haiku");
        q.add_argument("--split"); q.add_argument("--workers", type=int, default=6); q.add_argument("--limit", type=int); q.add_argument("--all-sources", action="store_true")
        q.add_argument("--results", help="per-run results of the tiers as JSON lines {uid, model, pass, cost_usd}"); q.add_argument("--weights"); q.add_argument("--parts", help="fit: the parts that get a weight, comma separated (default all)"); q.add_argument("--tiers", default="claude_haiku_4_5_high,claude_sonnet_4_5_high,claude_opus_4_5_high")
    b = sub.add_parser("bench"); b.add_argument("--map", required=True, help="{jobs: {id: {brief, steps, prompt}}}, a local file"); b.add_argument("--rows", default=os.path.join(HERE, "..", "docs", "internal", "router-limits", "bench-rows.json"))
    b.add_argument("--save", default=os.path.join(AGH, "data", "router-complexity-bench.json")); b.add_argument("--reads", type=int, default=3); b.add_argument("--weights"); b.add_argument("--model")
    b.add_argument("--arms", required=True, type=lambda x: x.split(","), help="the two models of the bench rows, the lower first"); b.add_argument("--focus", help="a job whose place among the passed jobs is printed")
    r = sub.add_parser("replay"); r.add_argument("--last", type=int, default=50); r.add_argument("--log"); r.add_argument("--priority", default=shipped()["priority"]); r.add_argument("--neutral", action="store_true", help="also print the g at which the hours cost what the router of that day cost")
    r.add_argument("--save", default=os.path.join(AGH, "data", "router-complexity-replay.json"))
    for name in ("rates", "spectrum"):
        q = sub.add_parser(name); q.add_argument("--readings", required=True, help="reading files of `read`, comma separated"); q.add_argument("--lab"); q.add_argument("--results"); q.add_argument("--out", default=PUBLIC)
        q.add_argument("--tiers", default="claude_haiku_4_5_high,claude_sonnet_4_5_high,claude_opus_4_5_high"); q.add_argument("--names", default="small,medium,big"); q.add_argument("--bins", type=int, default=5)
    a = p.parse_args()
    if a.cmd == "estimate":
        only = {int(x) for x in a.steps.split(",") if x} or None; cfg = json.loads(a.cfg) if a.cfg else shipped()
        r = estimate(open(a.brief).read() if a.brief else a.text, cfg, only)
        if a.json or "error" in r: print(json.dumps(r)); sys.exit(1 if "error" in r else 0)
        explain(r, cfg["weights"])
    else: {"read": read_cmd, "fit": fit_cmd, "eval": eval_cmd, "bench": bench_cmd, "replay": replay_cmd, "rates": rates_cmd, "spectrum": spectrum_cmd}[a.cmd](a)


if __name__ == "__main__": main()
