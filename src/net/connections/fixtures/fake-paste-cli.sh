#!/bin/sh
# A fake paste-code sign-in CLI for pasteCode.test.ts: `login --no-browser` prints a sign-in link, reads ONE line from stdin,
# exits 0 and writes $FAKE_DIR/.signed when the line is "good-code"; otherwise it prints an error that echoes the line and exits 1.
# It also writes the line count it got to $FAKE_DIR/.lines. `login --status` is exit 0 once .signed exists, else exit 1.
case "$*" in
  "login --status") [ -f "$FAKE_DIR/.signed" ] && exit 0; echo "Error: not signed in" >&2; exit 1 ;;
  "login --no-browser")
    printf 'Open this URL in a browser to sign in with Google:\n\n  https://sign.example.test/auth?state=abc\n\nPaste the authorization code (or full callback URL) and press Enter: '
    read -r line
    echo 1 > "$FAKE_DIR/.lines"
    if [ "$line" = "good-code" ]; then touch "$FAKE_DIR/.signed"; printf '\nSigned in\n'; exit 0; fi
    printf '\nError: the code %s was refused\n' "$line"; exit 1 ;;
esac
exit 2
