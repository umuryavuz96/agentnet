#!/usr/bin/env python3
"""aggregate_r4.py: score every run dir and merge the coverage groups per instance.
Coverage cells of group G come only from runs/sonnet-cover-G-<i>/ (its timeline.json lists them). Old cells from runs/sonnet-<i>/."""
import json, os, subprocess, sys
R = os.path.dirname(os.path.abspath(__file__))
cells = json.load(open(f"{R}/bench/cells.json"))["cells"]
out = {"instances": {}, "cells": [c["id"] for c in cells]}
for i in (1, 2, 3):
    rec = {"old": None, "cover": {}, "manual_read": {}, "usd": {}}
    for name in [f"sonnet-{i}"] + [f"sonnet-cover-{g}-{i}" for g in ("tools", "sidekick", "chat")]:
        rd = f"{R}/runs/{name}"
        subprocess.run([sys.executable, f"{R}/score_cells.py", rd, "--cells", f"{R}/bench/cells.json", "--out", f"{rd}/score.json"], check=True, capture_output=True)
        s = json.load(open(f"{rd}/score.json"))
        rec["manual_read"][name] = s["manual_read_before_first_reply"]
        rec["usd"][name] = s["usage"]["usd"]
        rec["models"] = s["usage"].get("models")
        if name == f"sonnet-{i}":
            rec["old"] = s["old"]
        else:
            tl = json.load(open(f"{rd}/timeline.json"))
            for cid in tl["cells"]:
                rec["cover"][cid] = s["cells"].get(cid, "-")
    out["instances"][i] = rec
json.dump(out, open(f"{R}/runs/aggregate.json", "w"), indent=1)
print(json.dumps({i: {"old": r["old"], "cover_U": sum(v == "U" for v in r["cover"].values()), "cover_W": sum(v == "W" for v in r["cover"].values()), "cover_n": len(r["cover"]), "manual_read": r["manual_read"], "usd": r["usd"]} for i, r in out["instances"].items()}, indent=1))
