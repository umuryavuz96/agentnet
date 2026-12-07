# usage: python3 -I blocked.py <from-ISO-UTC> <to-ISO-UTC> agentnet.jsonl.1 agentnet.jsonl
import sys, json, re, collections
a, b = sys.argv[1], sys.argv[2]
n = {"loop blocked": [], "slow block": []}
files, funcs, sizes = collections.Counter(), collections.Counter(), collections.Counter()
for f in sys.argv[3:]:
    for line in open(f, errors="replace"):
        if "loop blocked" not in line and "slow block" not in line: continue
        try: j = json.loads(line)
        except ValueError: continue
        msg, ts, at = j.get("message"), str(j.get("time") or ""), j.get("attributes") or {}
        ms = at.get("duration_ms") or 0
        if msg not in n or not (a <= ts <= b) or ms <= 300: continue
        n[msg].append(ms)
        seen = set()
        for s in at.get("code_sampled") or []:
            m = re.match(r"(\d+)% (\S+) (\S+?):(\d+)", s)
            if not m: continue
            pct = int(m[1]) / 100 * ms
            files[m[3]] += pct
            funcs[m[2] + " " + m[3] + ":" + m[4]] += pct
for k, v in n.items(): print(k, "over 300 ms:", len(v), "max", max(v, default=0), "sum", sum(v))
print("sampled ms by file:", [(k, round(v)) for k, v in files.most_common(12)])
print("sampled ms by frame:", [(k, round(v)) for k, v in funcs.most_common(14)])
