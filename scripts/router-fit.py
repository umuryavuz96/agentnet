#!/usr/bin/env python3
"""router-fit.py: propose the model router's score limits from recorded outcomes. It only prints; config/model-routing.json stays
the one place the limits are defined, and a person applies a proposal by editing that file.

  router-fit.py bands  [--db FILE] [--bench FILE] [--min-n N]   per score and model: n, pass, rework, cost; the proposed cuts
  router-fit.py replay [--last N] [--old FILE] [--log FILE]     the last N logged picks, routed with an old and the repo limits
  router-fit.py pieces [--out FILE]                            fit the piece score: held-out check, weights, cuts; writes the local index
  router-fit.py score  --brief FILE [--job TEXT] [--role R]     one brief broken down: pieces, nearest past pieces, values, weights, score
  router-fit.py proof  [--last N]                              the last N logged picks: old score and pick, piece score, what happened

Piece score (pieces, score, proof). A brief is cut into pieces: its title and goal, each line of `## Steps`, the owner's quote and
the file paths it names. Each piece is compared with the past pieces of the same kind by the words they share (TF-IDF cosine); the
8 nearest give the piece its value: the share of those past jobs that failed, weighted by closeness. A piece with no near past
piece takes the overall fail rate. The role is a piece too: its value is the fail rate of past jobs of that role. A logistic fit
turns the piece values, scope, novelty, risk and the model the job ran on into one fail risk; its weights come from the data.
The score is that risk in percent with the model set to the second tier (the default worker), so it reads "how likely does this
job fail there". Every training value of a job comes from older jobs only, so the fit and the check never see the job itself.
The index holds words of past briefs: it is written under $AGENTNET_HOME/data and must not enter the repo.

Data (local, never in the repo): $AGENTNET_HOME/data/agent-scores.db (tables picks, job_scores) and logs/model-routing.jsonl.
--bench is a paired-run file {"rows": [{"job", "score", "model", "pass", "cost_usd"}]}: every model ran every job, so it has no
selection bias. The scorecard has: a person or the score chose the model of each job. It is read per score only, never pooled.

Rule (one, for both sources): at one score, a model's cost per passed job = its total cost / its passed jobs. A failed job is
paid for and done again, so this is the expected cost to get one job right. A cut between two neighbour models is the place
that makes the sum of that cost over all jobs the lowest. A score counts only where both models have --min-n jobs.
pass = grade >= 4 and no rework (scorecard), or the held-back tests pass (bench)."""
import argparse, collections, json, math, os, re, sqlite3, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
AGH = os.path.expanduser(os.environ.get("AGENTNET_HOME") or "~/.local/share/agentnet")
CONFIG = os.path.join(HERE, "..", "config", "model-routing.json")
JOIN_MS = 60_000  # a pick belongs to the job its agent opened within a minute of it


def bands(): return json.load(open(CONFIG))["bands"]["value"]
def tier(model): return next((m for m in dict.fromkeys(b["model"] for b in bands()) if m in (model or "")), None)


def scorecard_rows(db):
    """One row per graded job that joins to a model pick: {score, model, pass, rework, cost_usd or None}."""
    con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
    picks = collections.defaultdict(list)
    for ts, role, ctx in con.execute("select ts, role, context_json from picks where kind = 'model'"):
        m = re.search(r"score=(-?\d+)", (json.loads(ctx or "{}").get("audit") or "").split("\n")[0])
        if m: picks[role].append((ts, int(m.group(1))))
    rows = []
    for agent, opened, model, grade, rework, cost in con.execute(
            "select agent, opened_at, model, grade, rework, cost_usd from job_scores where grade is not null"):
        near = [p for p in picks.get(agent, []) if abs(p[0] - opened) < JOIN_MS]
        if near and tier(model):
            rows.append({"score": min(near, key=lambda p: abs(p[0] - opened))[1], "model": tier(model),
                         "pass": int(grade >= 4 and not rework), "rework": int(bool(rework)), "cost_usd": cost or None})
    return rows


def cells(rows):
    """{(score, model): {n, passed, rework, cost (mean of the rows that have one), ncost}}"""
    out = {}
    for r in rows:
        c = out.setdefault((r["score"], r["model"]), {"n": 0, "passed": 0, "rework": 0, "sum": 0.0, "ncost": 0})
        c["n"] += 1; c["passed"] += r["pass"]; c["rework"] += r.get("rework", 0)
        if r.get("cost_usd"): c["sum"] += r["cost_usd"]; c["ncost"] += 1
    for c in out.values(): c["cost"] = c["sum"] / c["ncost"] if c["ncost"] else None
    return out


def per_pass(c):
    """Cost per passed job: mean cost / pass rate. None without a cost, infinite without a pass."""
    if not c or c["cost"] is None: return None
    return float("inf") if not c["passed"] else c["cost"] * c["n"] / c["passed"]


def table(rows, title):
    cs = cells(rows)
    print(f"\n## {title}: {len(rows)} rows (one per job and model)\n| score | model | n | passed | pass rate | rework | mean USD (n with cost) | USD per passed job |\n|---|---|---|---|---|---|---|---|")
    for (s, m), c in sorted(cs.items(), key=lambda kv: (kv[0][0], [b["model"] for b in bands()].index(kv[0][1]))):
        e, cost = per_pass(c), "-" if c["cost"] is None else f"{c['cost']:.2f}"
        each = "-" if e is None else "no pass" if e == float("inf") else f"{e:.2f}"
        print(f"| {s} | {m} | {c['n']} | {c['passed']} | {c['passed'] / c['n']:.0%} | {c['rework']} | {cost} ({c['ncost']}) | {each} |")
    return cs


def propose(rows, min_n, title):
    """For each pair of neighbour models: the cut with the lowest summed cost per passed job, over the scores both models cover."""
    cs = table(rows, title)
    models = list(dict.fromkeys(b["model"] for b in bands()))
    jobs_at = collections.Counter(r["score"] for r in rows)
    ok = lambda s, m: (s, m) in cs and cs[(s, m)]["n"] >= min_n and cs[(s, m)]["ncost"] >= min_n
    print(f"\n### Proposed cuts ({title}; a score counts when both models have {min_n}+ jobs with a cost)")
    for lo, hi in zip(models, models[1:]):
        both = sorted(s for s in jobs_at if ok(s, lo) and ok(s, hi))
        if not both:
            print(f"- {lo} -> {hi}: no score has both models. This source says nothing."); continue
        best = None
        for cut in [both[0] - 1] + both:  # the lower model keeps every score <= cut
            total = sum(jobs_at[s] * per_pass(cs[(s, lo if s <= cut else hi)]) for s in both)
            parts = ", ".join(f"{s}:{lo if s <= cut else hi}" for s in both)
            print(f"  - {lo} up to {cut}: USD {total:.2f} for the {sum(jobs_at[s] for s in both)} rows at scores {both[0]}-{both[-1]} ({parts})")
            if best is None or total < best[0]: best = (total, cut)
        where = f"{lo} is cheaper per passed job at every compared score: this source gives no reason for a lower cut" if best[1] == both[-1] else f"lowest at {lo} up to {best[1]}"
        print(f"- {lo} -> {hi}: {where}. Scores compared: {both}. Outside them this source says nothing.")


def replay(a):
    log = a.log or os.path.join(AGH, "logs", "model-routing.jsonl")
    old = a.old or os.path.join(AGH, "config", "model-routing.json")
    rows = [json.loads(l) for l in open(log) if l.strip()][-a.last:]
    def pick(cfg, i):
        env = {**os.environ, "MODEL_ROUTING_FILE": cfg}
        env.pop("AGENTNET_USAGE_FILE", None)
        out = subprocess.run(["bash", os.path.join(HERE, "pick-model.sh"), "--role", i["role"], "--scope", str(i["scope"]), "--novelty", str(i["novelty"]),
                              "--risk", str(i["risk"]), "--expect", i["expect"], "--usage", "0", "--no-log"], capture_output=True, text=True, env=env).stdout
        f = dict(p.split("=", 1) for p in out.split(" reason=")[0].split())
        return f["model"], f["effort"], int(f["score"])
    print(f"Replay of the last {len(rows)} picks in the log, usage mode normal for both (the limits alone differ).\nold = {old}\nnew = {os.path.normpath(CONFIG)}\n")
    print("| time | role | score | old | new | named by the owner |\n|---|---|---|---|---|---|")
    n_old, n_new, moved = collections.Counter(), collections.Counter(), collections.Counter()
    for r in rows:
        i = r["inputs"]
        o, n = pick(old, i), pick("/nonexistent", i)  # no file: the picker falls back to the repo's config
        n_old[o[0]] += 1; n_new[n[0]] += 1
        if o[:2] != n[:2]: moved[f"{o[0]}/{o[1]} -> {n[0]}/{n[1]}"] += 1
        print(f"| {r['ts'][5:16]} | {i['role']} | {n[2]} | {o[0]}/{o[1]} | {n[0]}/{n[1]}{' *' if o[:2] != n[:2] else ''} | {i.get('explicit') or ''} |")
    named = sum(1 for r in rows if r["inputs"].get("explicit"))
    print(f"\nrouted model, old: {dict(n_old)}\nrouted model, new: {dict(n_new)}\nmoved: {dict(moved) or 'none'}\nthe owner named the model in {named} of {len(rows)} picks; there the named model ran, whatever the limits")


# ---------- the piece score ----------
STEPS = re.compile(r"^#{1,6}\s+steps\b", re.I)
FILE = re.compile(r"(?:[\w.-]+/)*[\w-]+(?:\.[\w-]+)*\.(?:tsx?|vue|py|sh|md|json|swift|m?js|css|html|sql|ya?ml|toml)\b")
OWNER = re.compile(r"\bowner\b[^\n\"\u201c]{0,80}[\"\u201c]([^\"\u201d\n]{2,300})[\"\u201d]", re.I)
STOP = set("the and for with that this from into not are its each one than then but all any has have was will can may must only when where which also".split())
K, SIM_MIN, PRIOR_N, WARMUP = 8, 0.05, 10, 120
FEATURES = ["title", "step_max", "step_mean", "ask", "files", "role", "scope", "novelty", "risk", "tier"]
def toks(t): return [w for w in re.findall(r"[a-z][a-z0-9_-]{2,}", t.lower()) if w not in STOP]


def brief_pieces(md, job=""):
    """[(kind, text)]: title (with the job and goal words), step per `## Steps` line, ask, files. The same parts src/net/briefFacts.ts reads."""
    lines = md.split("\n"); at = next((i for i, l in enumerate(lines) if STEPS.match(l.strip())), -1); out = []
    t = re.search(r"^#\s+(.+)$", md, re.M)
    out.append(("title", ((t.group(1) if t else "") + " " + job).strip()))
    for l in (lines[at + 1:] if at >= 0 else []):
        if re.match(r"^#{1,6}\s", l.strip()): break
        m = re.match(r"^\s*\d+[.)]\s+(.+)$", l)
        if m: out.append(("step", m.group(1)))
    q = OWNER.search(md)
    if q: out.append(("ask", q.group(1)))
    f = sorted(set(FILE.findall(md)))
    if f: out.append(("files", " ".join(f)))
    return [(k, x) for k, x in out if toks(x)]


def load_jobs(scores_db, net_db):
    """Graded jobs, oldest first, with the pick line of their agent and their brief text when the file is still on disk."""
    sc = sqlite3.connect(f"file:{scores_db}?mode=ro", uri=True); net = sqlite3.connect(f"file:{net_db}?mode=ro", uri=True)
    agents = {r[0]: r for r in net.execute("select id, job, goal, audit, spawned_at from agents")}
    status = {r[0]: json.loads(r[1]) for r in net.execute("select agent_id, json from agent_status")}
    jobs = []
    for aid, jid, role, model, grade, rework, rounds, cost, goal, opened in sc.execute(
            "select agent_id, job_id, role, model, grade, rework, owner_rounds, cost_usd, goal, opened_at from job_scores where grade is not null order by opened_at"):
        ag = agents.get(aid)
        if not ag or not tier(model): continue
        audit = (ag[3] or "").split("\n")[0]
        m = re.search(r"score=(-?\d+).*?reason=scope(\d) nov(\d) risk(\d) ([a-z-]+)[+-]", audit)
        path = next((j.get("brief") for j in status.get(aid, {}).get("jobs", []) if j.get("id") == jid), None)
        try: md = open(os.path.expanduser(path)).read() if path and os.path.getsize(os.path.expanduser(path)) < 200_000 else ""
        except OSError: md = ""
        jobs.append({"id": f"{aid}/{jid}", "at": opened, "job": f"{ag[1] or ''} {goal or ag[2] or ''}".strip(), "md": md, "model": tier(model),
                     "fail": int(grade < 4 or bool(rework) or (rounds or 0) >= 1), "pass": int(grade >= 4 and not rework), "rework": int(bool(rework)), "cost_usd": cost or None,
                     "old": int(m.group(1)) if m else None, "scope": int(m.group(2)) if m else 2, "novelty": int(m.group(3)) if m else 2,
                     "risk": int(m.group(4)) if m else 1, "role": m.group(5) if m else re.sub(r"-\d+$", "", role or "")})
    return jobs


class Index:
    """Past pieces as TF-IDF vectors. `before` limits the neighbours to jobs older than that position (None = all)."""
    def __init__(self, jobs):
        self.jobs = jobs
        self.pieces = [(n, k, toks(x), x) for n, j in enumerate(jobs) for k, x in brief_pieces(j["md"], j["job"])]
        df = collections.Counter(w for _, _, t, _ in self.pieces for w in set(t))
        self.idf = {w: math.log(1 + len(self.pieces) / (1 + c)) for w, c in df.items()}
        self.vecs = [self.vec(t) for _, _, t, _ in self.pieces]

    def vec(self, t):
        v = {w: (1 + math.log(c)) * self.idf[w] for w, c in collections.Counter(t).items() if w in self.idf}
        n = math.sqrt(sum(x * x for x in v.values())) or 1.0
        return {w: x / n for w, x in v.items()}

    def base(self, before): js = self.jobs[:before]; return sum(j["fail"] for j in js) / max(1, len(js))

    def near(self, kind, text, before=None, skip=None):
        """The K nearest past pieces of this kind: [(closeness, job position, piece text)]."""
        q = self.vec(toks(text)); out = []
        for (n, k, _, x), v in zip(self.pieces, self.vecs):
            if k != kind or (before is not None and n >= before) or n == skip: continue
            sim = sum(q.get(w, 0.0) * y for w, y in v.items())
            if sim > SIM_MIN: out.append((sim, n, x))
        return sorted(out, reverse=True)[:K]

    def features(self, md, job, role, scope, novelty, risk, model, before=None, skip=None, detail=None):
        """One value per FEATURES name. A piece value is the closeness-weighted fail rate of its nearest past pieces; none near = the base rate."""
        before = len(self.jobs) if before is None else before
        base = self.base(before); vals = collections.defaultdict(list)
        for kind, text in brief_pieces(md, job):
            near = self.near(kind, text, before, skip)
            v = sum(s * self.jobs[n]["fail"] for s, n, _ in near) / sum(s for s, _, _ in near) if near else base
            vals[kind].append(v)
            if detail is not None: detail.append((kind, text, v, near))
        mean = lambda k: sum(vals[k]) / len(vals[k]) if vals[k] else base
        rj = [j for j in self.jobs[:before] if j["role"] == role and j is not (self.jobs[skip] if skip is not None else None)]
        rolev = (sum(j["fail"] for j in rj) + PRIOR_N * base) / (len(rj) + PRIOR_N)
        models = list(dict.fromkeys(b["model"] for b in bands()))
        return {"title": mean("title"), "step_max": max(vals["step"]) if vals["step"] else base, "step_mean": mean("step"), "ask": mean("ask"), "files": mean("files"),
                "role": rolev, "scope": scope, "novelty": novelty, "risk": risk, "tier": models.index(model)}


def logit_fit(X, y, l2=30.0, steps=1500, lr=0.2):
    """Plain logistic regression on standardised columns. Returns (mean, sd, weights, bias). l2 30: of 1 and 30 it did better on the held-out blocks."""
    n, d = len(X), len(X[0])
    mu = [sum(r[c] for r in X) / n for c in range(d)]; sd = [math.sqrt(sum((r[c] - mu[c]) ** 2 for r in X) / n) or 1.0 for c in range(d)]
    Z = [[(r[c] - mu[c]) / sd[c] for c in range(d)] for r in X]; w = [0.0] * d; b = 0.0
    for _ in range(steps):
        g = [0.0] * d; gb = 0.0
        for z, t in zip(Z, y):
            e = 1 / (1 + math.exp(-(b + sum(a * x for a, x in zip(w, z))))) - t
            gb += e
            for c in range(d): g[c] += e * z[c]
        w = [a - lr * (gc + l2 * a) / n for a, gc in zip(w, g)]; b -= lr * gb / n
    return mu, sd, w, b


def risk_pct(model, f, as_model=None):
    """The score: fail risk in percent. as_model fixes the model so that the score describes the job, not who ran it."""
    mu, sd, w, b = model["mu"], model["sd"], model["w"], model["b"]
    x = [f[k] if not (k == "tier" and as_model is not None) else as_model for k in FEATURES]
    return 100 / (1 + math.exp(-(b + sum(a * (v - m) / s for a, v, m, s in zip(w, x, mu, sd)))))


def auc(xs, ys):
    pos = [x for x, t in zip(xs, ys) if t]; neg = [x for x, t in zip(xs, ys) if not t]
    return sum((p > q) + 0.5 * (p == q) for p in pos for q in neg) / (len(pos) * len(neg)) if pos and neg else float("nan")


def fit_pieces(a):
    jobs = load_jobs(a.db, a.net_db); ix = Index(jobs)
    print(f"{len(jobs)} graded jobs, {sum(1 for j in jobs if j['md'])} with a brief on disk, {len(ix.pieces)} pieces, {sum(j['fail'] for j in jobs)} failed (grade under 4, rework or an owner round)")
    print("jobs per model: " + ", ".join(f"{m} {c}" for m, c in collections.Counter(j["model"] for j in jobs).items()))
    F = [ix.features(j["md"], j["job"], j["role"], j["scope"], j["novelty"], j["risk"], j["model"], before=n) for n, j in enumerate(jobs)]
    rows = lambda ns: ([[F[n][k] for k in FEATURES] for n in ns], [jobs[n]["fail"] for n in ns])
    # held-out check, forward in time: 4 blocks; each block is scored with weights fitted on the jobs before it only
    n0, N = WARMUP, len(jobs); blocks = [range(n0 + (N - n0) * i // 5, n0 + (N - n0) * (i + 1) // 5) for i in range(1, 5)]; held = {}
    for bl in blocks:
        mu, sd, w, b = logit_fit(*rows(range(n0, bl[0])))
        for n in bl: held[n] = risk_pct({"mu": mu, "sd": sd, "w": w, "b": b}, F[n], 1)
    test = list(held); son = [n for n in test if jobs[n]["model"] == second]
    print(f"\n## Held-out check: {len(test)} jobs in 4 time blocks, each scored with weights from older jobs only ({sum(jobs[n]['fail'] for n in test)} failed; {len(son)} ran on {second}, {sum(jobs[n]['fail'] for n in son)} failed)")
    print("AUC = the chance that a failed job has a higher score than a job that did not fail. 0.5 = no better than a coin.")
    print("| score | AUC all held-out jobs | AUC jobs on " + second + " |\n|---|---|---|")
    for name, fn in (("piece score", lambda n: held[n]), ("old score", lambda n: jobs[n]["old"] if jobs[n]["old"] is not None else 0)):
        print(f"| {name} | {auc([fn(n) for n in test], [jobs[n]['fail'] for n in test]):.3f} | {auc([fn(n) for n in son], [jobs[n]['fail'] for n in son]):.3f} |")
    for k in FEATURES[:6]:
        print(f"| piece value alone: {k} | {auc([F[n][k] for n in test], [jobs[n]['fail'] for n in test]):.3f} | {auc([F[n][k] for n in son], [jobs[n]['fail'] for n in son]):.3f} |")
    f, n1 = sum(jobs[n]["fail"] for n in test), len(test)
    print(f"Noise: with {f} failed of {n1}, one AUC moves by about +/- {2 * math.sqrt(1 / (12 * f) + 1 / (12 * (n1 - f))):.2f} by chance (2 standard errors, rough).")
    # the weights the index ships: fitted on every job after the warm-up
    mu, sd, w, b = logit_fit(*rows(range(WARMUP, len(jobs)))); m = {"mu": mu, "sd": sd, "w": w, "b": b}
    print("\n## Weights (per standard deviation of the piece value; larger = the piece moves the score more)\n| piece | weight |\n|---|---|")
    for k, x in sorted(zip(FEATURES, w), key=lambda kv: -abs(kv[1])): print(f"| {k} | {x:+.3f} |")
    # cuts on the piece score: buckets of 5 points, each job scored from older jobs only, the same rule as `bands`
    scored = [{"score": int(risk_pct(m, F[n], 1) // 5) * 5, "model": jobs[n]["model"], "pass": jobs[n]["pass"], "rework": jobs[n]["rework"], "cost_usd": jobs[n]["cost_usd"]} for n in range(WARMUP, len(jobs))]
    propose(scored, a.min_n, "piece score in buckets of 5 (scorecard, weights in-sample)")
    out = a.out or os.path.join(AGH, "data", "router-pieces.json")
    json.dump({"about": "router-fit.py pieces: local, holds words of past briefs, never commit", "model": m,
               "jobs": [{k: j[k] for k in ("id", "at", "job", "md", "model", "fail", "pass", "rework", "cost_usd", "old", "scope", "novelty", "risk", "role")} for j in jobs]}, open(out, "w"))
    print(f"\nwrote {out}")


def load_index(a):
    d = json.load(open(a.index or os.path.join(AGH, "data", "router-pieces.json")))
    return Index(d["jobs"]), d["model"]


def explain(ix, m, md, job, role, scope, novelty, risk, skip=None, before=None, show=True):
    detail = []; f = ix.features(md, job, role, scope, novelty, risk, second, before=before, skip=skip, detail=detail)
    score = risk_pct(m, f, 1)
    if show:
        print("| piece | text | value (fail rate of the nearest) | nearest past pieces: closeness, model, outcome, text |\n|---|---|---|---|")
        for kind, text, v, near in detail:
            ns = "; ".join(f"{s:.2f} {ix.jobs[n]['model']} {'FAIL' if ix.jobs[n]['fail'] else 'ok'} \"{x[:50]}\"" for s, n, x in near[:3]) or "none near: base rate"
            print(f"| {kind} | {text[:70]} | {v:.2f} | {ns} |")
        print("\n| piece in the score | value | weight | pull on the score |\n|---|---|---|---|")
        for k, wt, mu, sd in zip(FEATURES, m["w"], m["mu"], m["sd"]):
            v = 1 if k == "tier" else f[k]
            print(f"| {k} | {v:.2f} | {wt:+.3f} | {wt * (v - mu) / sd:+.3f} |")
        print(f"\npiece score = {score:.0f} (fail risk in percent on {second})")
    return score


def score_cmd(a):
    ix, m = load_index(a); md = open(a.brief).read()
    skip = next((n for n, j in enumerate(ix.jobs) if j["md"] == md), None)  # the brief's own past job is never its neighbour
    explain(ix, m, md, a.job, a.role, a.scope, a.novelty, a.risk, skip=skip)


def proof(a):
    ix, m = load_index(a); log = a.log or os.path.join(AGH, "logs", "model-routing.jsonl")
    rows = [json.loads(l) for l in open(log) if l.strip()][-a.last:]
    print("| time | role | old score | old pick | piece score | ran on | result | note |\n|---|---|---|---|---|---|---|---|")
    for r in rows:
        i = r["inputs"]; ts = time.mktime(time.strptime(r["ts"][:19], "%Y-%m-%dT%H:%M:%S")) * 1000
        n = next((n for n, j in enumerate(ix.jobs) if abs(j["at"] - ts) < JOIN_MS and r["job"] and r["job"] in j["job"]), None)
        j = ix.jobs[n] if n is not None else None
        s = explain(ix, m, j["md"] if j else "", j["job"] if j else r["job"], i["role"], i["scope"], i["novelty"], i["risk"], before=n, show=False)
        print(f"| {r['ts'][5:16]} | {i['role']} | {r['score']} | {r.get('routed', r['model'])} | {s:.0f}{'' if j and j['md'] else ' (no brief: job text only)'} | {r['model']} | "
              f"{'-' if not j else 'FAIL' if j['fail'] else 'ok'} | {'not graded yet' if not j else 'rework' if j['rework'] else ''} |")


p = argparse.ArgumentParser(prog="router-fit.py", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
sub = p.add_subparsers(dest="cmd", required=True)
b = sub.add_parser("bands"); b.add_argument("--db", default=os.path.join(AGH, "data", "agent-scores.db")); b.add_argument("--bench"); b.add_argument("--min-n", type=int, default=10)
r = sub.add_parser("replay"); r.add_argument("--last", type=int, default=50); r.add_argument("--old"); r.add_argument("--log")
for name in ("pieces", "score", "proof"):
    q = sub.add_parser(name); q.add_argument("--db", default=os.path.join(AGH, "data", "agent-scores.db")); q.add_argument("--net-db", default=os.path.join(AGH, "data", "agentnet.db"))
    q.add_argument("--index"); q.add_argument("--out"); q.add_argument("--min-n", type=int, default=10); q.add_argument("--last", type=int, default=50); q.add_argument("--log")
    q.add_argument("--brief"); q.add_argument("--job", default=""); q.add_argument("--role", default="backend")
    q.add_argument("--scope", type=int, default=2); q.add_argument("--novelty", type=int, default=2); q.add_argument("--risk", type=int, default=1)
a = p.parse_args()
second = list(dict.fromkeys(x["model"] for x in bands()))[1]  # the default worker tier: the score is the fail risk there
if a.cmd == "bands":
    print("Current bands: " + ", ".join(f"<= {x['max_score']} {x['model']}/{x['effort']}" if x["max_score"] is not None else f"above {x['model']}/{x['effort']}" for x in bands()))
    if os.path.exists(a.db): propose(scorecard_rows(a.db), a.min_n, "scorecard (graded jobs joined to their pick)")
    else: print(f"no scorecard at {a.db}", file=sys.stderr)
    if a.bench: propose(json.load(open(a.bench))["rows"], 2, "paired bench")
elif a.cmd == "replay": replay(a)
elif a.cmd == "pieces": fit_pieces(a)
elif a.cmd == "score": score_cmd(a)
elif a.cmd == "proof": proof(a)
