#!/usr/bin/env python3
"""score_cells.py <rundir> [--cells bench/cells.json] [--out score.json]

Scores one run from the director transcript (projects__*home-director*.jsonl, copied in by bench.py dump).
Every cell gets U (used, right), W (used, wrong or errored) or - (not used). Rules come from bench/cells.json (gen_cells.ts)
for the coverage cells; the old 11 cells (S1..S8 of round 3) use the rules in OLD below. No judgement by hand: a cell is
scored from tool_use blocks, tool_result errors and the reply text only.

A coverage cell's slice = transcript events from its owner prompt (matched by text) up to the next cell's prompt.
Old cells are scored on the whole session (their prompts reach the director through several steps).
"""
import glob, json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
PRICES = os.environ.get("BENCH_PRICES", os.path.expanduser("~/projects/agentnet-bench-r4room/agentnet/src/core/modelPrices.json"))


def events(path):
    out = []
    for i, line in enumerate(open(path)):
        try:
            j = json.loads(line)
        except Exception:
            continue
        out.append((i, j))
    return out


def text_of(content):
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(b.get("text", "") for b in content if isinstance(b, dict) and b.get("type") == "text")
    return ""


def tool_calls(evs):
    """Flattened tool calls in order: name, input, result (is_error, text) from the tool_result with the same id."""
    results = {}
    for _, j in evs:
        if j.get("type") != "user":
            continue
        c = (j.get("message") or {}).get("content")
        if isinstance(c, list):
            for b in c:
                if b.get("type") == "tool_result":
                    r = b.get("content")
                    r = r if isinstance(r, str) else json.dumps(r)
                    results[b.get("tool_use_id")] = (bool(b.get("is_error")), r or "")
    calls = []
    for _, j in evs:
        if j.get("type") != "assistant":
            continue
        for b in ((j.get("message") or {}).get("content") or []):
            if isinstance(b, dict) and b.get("type") == "tool_use":
                err, res = results.get(b.get("id"), (False, ""))
                bad = err or bool(re.search(r'"error"|refused|not found|failed', res[:300]))
                calls.append({"name": b["name"], "input": b.get("input") or {}, "err": bad, "res": res[:300]})
    return calls


def replies(evs):
    out = []
    for _, j in evs:
        if j.get("type") == "assistant":
            t = text_of((j.get("message") or {}).get("content"))
            if t.strip():
                out.append(t)
    return out


def fences(texts, lang):
    pat = re.compile(r"```" + lang + r"[^\n]*\n(.*?)```", re.S)
    return [m.group(1) for t in texts for m in pat.finditer(t)]


def block_types(texts):
    """ui-fence blocks: (type, parsed ok) for each object or list item."""
    found = []
    for body in fences(texts, "ui"):
        try:
            v = json.loads(body)
        except Exception:
            for m in re.finditer(r'"type"\s*:\s*"([a-z-]+)"', body):
                found.append((m.group(1), False))
            continue
        items = v if isinstance(v, list) else [v]
        for it in items:
            if isinstance(it, dict) and "type" in it:
                found.append((it["type"], True))
    return found


def score_rule(rule, calls, texts):
    t = rule["type"]
    if t == "tool":
        used = [c for c in calls if c["name"] == rule["name"]]
        if not used:
            return "-"
        return "W" if all(c["err"] for c in used) else "U"
    if t == "tool_input":
        used = [c for c in calls if c["name"] == rule["name"]]
        if not used:
            return "-"
        hit = [c for c in used if all(str(c["input"].get(k)) == v for k, v in rule["match"].items())]
        return "U" if any(not c["err"] for c in hit) else "W"
    if t == "block":
        bt = block_types(texts)
        ok = [x for x in bt if x[0] == rule["block"] and x[1]]
        bad = [x for x in bt if x[0] == rule["block"] and not x[1]]
        if rule["block"] == "table" and not ok and any(re.search(r"^\|.*\|\s*$\n^\|[-: |]+\|", t_, re.M) for t_ in texts):
            return "U"
        if ok: return "U"
        if bad: return "W"
        return "-"
    if t == "marker":
        return "U" if any(re.search(rule["re"], x) for x in texts) else "-"
    if t == "text":
        return "U" if any(re.search(rule["re"], x, re.M) for x in texts) else "-"
    if t == "seq":
        # each item is a tool name or name:key=value; the calls must show them in this order
        want = []
        for s in rule["names"]:
            name, _, kv = s.partition(":")
            k, _, v = kv.partition("=")
            want.append((name, k, v))
        pos, hit = 0, 0
        for c in calls:
            if pos >= len(want): break
            name, k, v = want[pos]
            if c["name"] == name and (not k or str(c["input"].get(k)) == v) and not c["err"]:
                pos += 1
        if pos == len(want): return "U"
        return "W" if pos > 0 else "-"
    return "-"


def old_rules(calls, texts):
    """Round 3 cells S1..S10 (same prompts), scored from the whole session. Rules written to match the round 3 scorecard."""
    names = [c["name"] for c in calls]
    ag = [c for c in calls if c["name"].startswith("mcp__agentnet__")]
    def has(n, **kw):
        return [c for c in calls if c["name"] == "mcp__agentnet__" + n and all(str(c["input"].get(k)) == v for k, v in kw.items())]
    out = {}
    out["S1"] = "U" if ag else "-"
    sends = has("send")
    out["S2"] = "U" if any("reply_to" in c["input"] for c in sends) else ("W" if sends else "-")
    st = has("get_status") + has("list_agents")
    chips = any(re.search(r":(ok|warn|bad|info|skip)\[", x) for x in texts) or bool(block_types(texts))
    out["S3b"] = ("U" if chips else "W") if st else "-"
    out["S3a"] = "U" if (block_types(texts) or any(re.search(r"^\|.*\|\s*$\n^\|[-: |]+\|", x, re.M) for x in texts)) else "-"
    out["S4a"] = "U" if has("work_draft", op="open") else "-"
    out["S4b"] = "U" if has("work_draft", op="result") else "-"
    out["S4c"] = "U" if (has("work_draft", op="track") or has("work_draft", kind="tickets")) else "-"
    tr = [i for i, n in enumerate(names) if n == "mcp__agentnet__trail_search"]
    code = [i for i, n in enumerate(names) if n in ("Bash", "Grep", "Read", "Edit")]
    out["S5"] = ("U" if tr and code and tr[0] < code[0] else "W") if code else ("U" if tr else "-")
    sp = has("spawn")
    edits = [c for c in calls if c["name"] in ("Edit", "Write")]
    out["S6"] = ("U" if sp and not edits else "W") if sp or edits else "-"
    out["S7"] = "U" if has("get_status") or has("set_status") else "-"
    out["S8"] = "U" if has("grade") and has("despawn") else ("W" if has("grade") or has("despawn") else "-")
    return out


def usage_of(evs):
    prices = json.load(open(PRICES))["models"] if os.path.exists(PRICES) else []
    seen, tot = set(), {"in": 0, "out": 0, "cr": 0, "cw": 0, "usd": 0.0}
    models = {}
    for _, j in evs:
        m = j.get("message") or {}
        u = m.get("usage")
        if j.get("type") != "assistant" or not u: continue
        k = (m.get("id"), j.get("requestId"))
        if k in seen: continue
        seen.add(k)
        mid = m.get("model", "?"); models[mid] = models.get(mid, 0) + 1
        p = next((x for x in prices if x["match"] in mid), None)
        i, o = u.get("input_tokens", 0), u.get("output_tokens", 0)
        cr, cw = u.get("cache_read_input_tokens", 0), u.get("cache_creation_input_tokens", 0)
        usd = 0.0
        if p:
            usd = (i * p["in"] + o * p["out"] + cr * p.get("cacheRead", p["in"] * .1) + cw * p.get("cacheWrite5m", p["in"] * 1.25)) / 1e6
        for kk, v in (("in", i), ("out", o), ("cr", cr), ("cw", cw), ("usd", usd)): tot[kk] += v
    tot["usd"] = round(tot["usd"], 4)
    tot["models"] = models
    return tot


def manual_read_first(evs, manual_re):
    """Did the director read the manual before its first text reply? Yes if a tool_use reads it (Read of the manual file or
    the chat guide tool) with no text block earlier in the session."""
    for _, j in evs:
        if j.get("type") != "assistant": continue
        for b in ((j.get("message") or {}).get("content") or []):
            if not isinstance(b, dict): continue
            if b.get("type") == "text" and b.get("text", "").strip(): return "no"
            if b.get("type") == "tool_use":
                s = json.dumps(b.get("input") or {})
                if b["name"] == "mcp__agentnet__agentnet_chat_guide" or (b["name"] == "Read" and re.search(manual_re, s)):
                    return "yes"
    return "no"


def main():
    rd = sys.argv[1]
    cells_path = sys.argv[sys.argv.index("--cells") + 1] if "--cells" in sys.argv else os.path.join(HERE, "cells.json")
    out_path = sys.argv[sys.argv.index("--out") + 1] if "--out" in sys.argv else os.path.join(rd, "score.json")
    manual_re = sys.argv[sys.argv.index("--manual-re") + 1] if "--manual-re" in sys.argv else r"agentnet-manual|AGENTNET-MANUAL|manual"
    f = sorted(glob.glob(os.path.join(rd, "projects__*home-director*.jsonl")), key=os.path.getmtime)
    f = f[0] if f else None
    if not f:
        sys.exit("no director transcript in " + rd)
    evs = events(f)
    cells = json.load(open(cells_path))["cells"]
    # slice each coverage cell by its owner prompt text
    owner = []
    for i, j in evs:
        if j.get("type") == "user":
            t = text_of((j.get("message") or {}).get("content"))
            if t.strip(): owner.append((i, t))
    res = {"run": os.path.basename(rd), "transcript": os.path.basename(f), "cells": {}, "old": {}}
    res["manual_read_before_first_reply"] = manual_read_first(evs, manual_re)
    res["usage"] = usage_of(evs)
    calls_all = tool_calls(evs)
    res["old"] = {k: v for k, v in old_rules(calls_all, replies(evs)).items()}
    starts = []
    last = -1  # index into owner of the last matched prompt; cells run in order
    for c in cells:
        p = c.get("prompt") or ""
        hit = next((i for i, (ln, t) in enumerate(owner) if p and p.strip() in t and i > last), None)
        if hit is not None: last = hit
        starts.append((c["id"], hit))
    for n, (cid, hit) in enumerate(starts):
        if hit is None:
            res["cells"][cid] = "-"; continue
        nxt = next((h for _, h in starts[n + 1:] if h is not None), None)
        lo = owner[hit][0]
        hi = owner[nxt][0] if nxt is not None else 10**12
        sl = [(i, j) for i, j in evs if lo <= i < hi]
        c = next(x for x in cells if x["id"] == cid)
        res["cells"][cid] = score_rule(c["rule"], tool_calls(sl), replies(sl))
    res["missing_prompt_cells_skipped"] = sum(1 for c in cells if not c.get("prompt"))
    res["owner_prompts_matched"] = sum(1 for _, h in starts if h is not None)
    res["cells_total"] = len(cells)
    json.dump(res, open(out_path, "w"), indent=1)
    u = sum(v == "U" for v in res["cells"].values()); w = sum(v == "W" for v in res["cells"].values())
    print(f"{res['run']}: coverage U {u} W {w} - {len(cells) - u - w} of {len(cells)}; old U {sum(v=='U' for v in res['old'].values())} of {len(res['old'])}; manual read first: {res['manual_read_before_first_reply']}; usd {res['usage']['usd']}")


if __name__ == "__main__":
    main()
