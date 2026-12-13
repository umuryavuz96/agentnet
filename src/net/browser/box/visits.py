# The visits of Chrome's history file since a time, for the sign-in's end: one JSON line [[url, transition], ...]. Chrome holds the file
# open, so a copy in the box's own /tmp is read and removed.
import json, os, shutil, sqlite3, sys, tempfile
src, since = "/profile/Default/History", int(sys.argv[1])
rows = []
if os.path.exists(src):
    d = tempfile.mkdtemp()
    try:
        for x in ("", "-wal", "-journal"):
            if os.path.exists(src + x): shutil.copyfile(src + x, os.path.join(d, "History" + x))
        rows = sqlite3.connect(os.path.join(d, "History")).execute("select u.url, v.transition from visits v join urls u on u.id = v.url where v.visit_time >= ?", ((since + 11644473600000) * 1000,)).fetchall()
    except Exception: rows = []
    finally: shutil.rmtree(d, True)
print(json.dumps(rows))
