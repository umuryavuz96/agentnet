# usage: python3 -I health.py <seconds> <out.txt>; polls /v1/health every 250 ms
import sys, time, urllib.request
end, out = time.time() + float(sys.argv[1]), open(sys.argv[2], "w")
rows = []
while time.time() < end:
    t = time.perf_counter()
    try: code = urllib.request.urlopen("http://127.0.0.1:3096/v1/health", timeout=10).status
    except Exception: code = 0
    ms = (time.perf_counter() - t) * 1000
    rows.append(ms); out.write(f"{time.strftime('%H:%M:%S')} {code} {ms:.1f}\n"); out.flush()
    time.sleep(0.25)
rows.sort(); n = len(rows)
out.write(f"n {n} p50 {rows[n//2]:.1f} p95 {rows[int(n*0.95)]:.1f} p99 {rows[int(n*0.99)]:.1f} max {rows[-1]:.1f}\n")
