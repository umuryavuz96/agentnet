#!/bin/sh
# A fake paste-code sign-in CLI for pasteCode.test.ts and planPrompt.test.ts. It models agy 1.5.31 (prompt texts read from its binary):
#   `login --no-browser` prints the sign-in link, then "Paste the authorization code (or full callback URL) and press Enter: " and reads ONE line.
#   "good-code": with $FAKE_PLANS unset or 0 it is signed in at once. With FAKE_PLANS=N it prints "Select a plan:", N numbered plans and
#   "Enter plan number (1-N, or q to cancel): ", then reads a line. A valid number: "Signed in (x)." and exit 0. "q": cancelled, exit 1.
#   Anything else: the "Invalid selection" line and the prompt again. Stdin closed (end of file) at a prompt: "Error: login cancelled: no input was entered."
#   any other code: "Error: the code <line> was refused", exit 1. $FAKE_BADURL=1: "Invalid callback URL. ..." and exit 1.
#   $FAKE_PLANFMT=partial prints every plan line in the known format except the last one.
#   $FAKE_PLANFMT=odd prints the plan lines in a format no parser knows (only the prompt is reliable).
# Every line it reads is appended to $FAKE_DIR/.picks. `login --status` is exit 0 once $FAKE_DIR/.signed exists, else exit 1.
case "$*" in
  "login --status") [ -f "$FAKE_DIR/.signed" ] && exit 0; echo "Error: not signed in" >&2; exit 1 ;;
  "login --no-browser")
    printf 'Open this URL in a browser to sign in with Google:\n\n  https://sign.example.test/auth?state=abc\n\nPaste the authorization code (or full callback URL) and press Enter: '
    read -r line
    echo 1 > "$FAKE_DIR/.lines"
    if [ "$FAKE_BADURL" = 1 ]; then printf '\nInvalid callback URL. Please paste the authorization code shown in your browser.\n'; exit 1; fi
    if [ "$line" != "good-code" ]; then printf '\nError: the code %s was refused\n' "$line"; exit 1; fi
    n=${FAKE_PLANS:-0}
    if [ "$n" -gt 0 ]; then
      printf '\nSelect a plan:\n'; i=1; while [ $i -le "$n" ]; do if [ "$FAKE_PLANFMT" = odd ] || { [ "$FAKE_PLANFMT" = partial ] && [ $i -eq $n ]; }; then printf '* plan-%d (x)\n' $i; else printf '  %d. Plan %d\n' $i $i; fi; i=$((i+1)); done
      while :; do
        printf 'Enter plan number (1-%d, or q to cancel): ' "$n"
        read -r pick || { printf '\nError: login cancelled: no input was entered.\n'; exit 1; }
        echo "$pick" >> "$FAKE_DIR/.picks"
        [ "$pick" = q ] && { printf '\nError: login cancelled.\n'; exit 1; }
        case "$pick" in ''|*[!0-9]*) ok=0 ;; *) if [ "$pick" -ge 1 ] && [ "$pick" -le "$n" ]; then ok=1; else ok=0; fi ;; esac
        [ $ok = 1 ] && break
        printf '\nInvalid selection "%s". Enter a number between 1 and %d, or q to cancel.\n' "$pick" "$n"
      done
    fi
    touch "$FAKE_DIR/.signed"; printf '\nSigned in (x).\n'; exit 0 ;;
esac
exit 2
