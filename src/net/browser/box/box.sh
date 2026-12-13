# The box's main program, under docker's init (--init). "$1": "control" (stdin and stdout are Chrome's control pipe) or "window" (no
# control line: the owner signs in through the picture; the end of stdin is the quit request). The rest are Chrome's switches.
# Chrome starts only when the way out (relay.py) listens, so its first page never goes anywhere else.
set -u
mode="$1"; shift
Xvfb :1 -screen 0 1280x800x24 -nolisten tcp >/dev/null 2>&1 &
python3 - <<'PY' || exit 3
import os, socket, time
end = time.time() + 30
while time.time() < end:
    try:
        if os.path.exists("/tmp/.X11-unix/X1"): socket.create_connection(("127.0.0.1", 3128), 1).close(); raise SystemExit(0)
    except OSError: pass
    time.sleep(0.05)
raise SystemExit(1)
PY
# One box at a time uses this profile (agentnet starts them one after the other): a lock of a box that was ended hard is stale.
rm -f /profile/SingletonLock /profile/SingletonSocket /profile/SingletonCookie
# A window shows only the pages it is given: the tabs of earlier windows go (BOX_SAVED_TABS: chrome.ts SAVED_TABS), the cookies stay.
if [ "$mode" = window ]; then rm -rf /profile/"${BOX_SAVED_TABS:?}"*; fi
set -- --user-data-dir=/profile --no-first-run --no-default-browser-check --restore-last-session --password-store=basic \
  --window-position=0,0 --window-size=1280,800 --proxy-server=http://127.0.0.1:3128 --proxy-bypass-list='<-loopback>' "$@"
if [ "$mode" = control ]; then exec google-chrome-stable --remote-debugging-pipe "$@" 3<&0 4>&1 </dev/null >/dev/null 2>&1; fi
# --kiosk: the owner sees the web page alone, with no tabs, address bar or menu. screen.py drops the keys and clicks that open more.
exec 3<&0 # sh gives a job in the background /dev/null as its stdin: the watcher reads the real one through 3
google-chrome-stable --kiosk "$@" </dev/null >/dev/null 2>&1 3<&- &
pid=$!
(cat <&3 >/dev/null; kill -INT "$pid" 2>/dev/null) &
exec 3<&-
wait "$pid"
