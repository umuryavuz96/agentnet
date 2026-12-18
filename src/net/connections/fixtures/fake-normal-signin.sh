#!/bin/sh
# `claude auth login` and `claude auth status` of a normal sign-in: the login is one file in the account's config folder.
[ "$1" = setup-token ] && exec "$(dirname "$0")/fake-token-signin.sh" "$@"
login="$CLAUDE_CONFIG_DIR/.fake-login"
case "$1 $2" in
"auth login")
  [ -t 0 ] || exit 3
  printf 'Open https://example.test/authorize\nPaste code here if prompted\n> '
  IFS= read -r answer
  case "$answer" in code-test) who=;; code-as-*) who="${answer#code-as-}";; *) who=bad;; esac # code-as-<name>: this person signs in
  [ "$who" != bad ] || { printf '\nError: invalid code\n'; exit 4; }
  echo "$who" > "$login"; printf '\nLogin successful\n' ;;
"auth status") if [ -f "$login" ]; then who=$(cat "$login"); echo "{\"loggedIn\": true, \"loginExpiresAt\": \"2027-01-14T10:00:00Z\"${who:+, \"email\": \"$who@example.test\", \"orgId\": \"org-1\"}}"; else echo '{"loggedIn": false}'; exit 1; fi ;;
*) exit 2 ;;
esac
