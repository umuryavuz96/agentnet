#!/bin/sh
# A fake `codex` for providers.test.ts: the three commands the connect flow uses. $CODEX_HOME is the account folder.
case "$1 $2" in
  "login status")
    if [ -f "$CODEX_HOME/auth.json" ]; then echo "Logged in using ChatGPT" >&2; exit 0; fi
    echo "Not logged in" >&2; exit 1 ;;
  "login --device-auth")
    printf 'Welcome to Codex [v\033[90m0.0.0\033[0m]\n\nFollow these steps to sign in with ChatGPT using device code authorization:\n\n1. Open this link in your browser and sign in to your account\n   \033[94mhttps://auth.example.test/codex/device\033[0m\n\n2. Enter this one-time code \033[90m(expires in 15 minutes)\033[0m\n   \033[94mABCD-12345\033[0m\n\n'
    i=0
    while [ $i -lt 100 ]; do
      if [ -f "$CODEX_HOME/.finish" ]; then rm -f "$CODEX_HOME/.finish"; echo '{"tokens":"fake"}' > "$CODEX_HOME/auth.json"; exit 0; fi
      i=$((i+1)); sleep 0.1
    done
    exit 3 ;;
  "logout ")
    rm -f "$CODEX_HOME/auth.json"; echo "Logged out"; exit 0 ;;
esac
exit 2
