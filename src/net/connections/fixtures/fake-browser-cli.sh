#!/bin/sh
# A fake browser sign-in CLI for browserOpen.test.ts. $FAKE_MODE: print = print "visit: <url>" then wait; open = call `open <url>` (as claude does), print another link, wait.
# Both end when $FAKE_DIR/.finish exists. The CLI never signs in: status stays "not connected".
case "$*" in
  "auth status --json") echo '{"loggedIn":false}'; exit 0 ;;
  "login --status") echo "Error: not signed in" >&2; exit 1 ;;
esac
case "$FAKE_MODE" in
  print) printf 'Opening your browser...\nIf the browser does not open, visit:\n\n  https://sign.example.test/auth?state=abc&redirect_uri=http%%3A%%2F%%2Flocalhost%%3A1%%2Fcb\n\nWaiting\n' ;;
  open) open "https://sign.example.test/loopback?x=1"; printf 'Paste code here > ' ;;
  none) printf 'nothing useful\n' ;;
esac
i=0; while [ $i -lt "${FAKE_TICKS:-100}" ]; do [ -f "$FAKE_DIR/.finish" ] && exit 0; i=$((i+1)); sleep 0.1; done
exit 3
