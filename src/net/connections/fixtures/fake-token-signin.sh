#!/bin/sh
[ "$1" = setup-token ] || exit 2
[ -t 0 ] || exit 3
printf '%s\n%s\n' "$HOME" "$$" > "$FAKE_SIGNIN_INFO"
printf 'Open https://example.test/authorize\nPaste code here if prompted\n> '
IFS= read -r answer
[ "$answer" = 'code-test' ] || exit 4
printf '\nToken: sk-ant-oat01-tok-test\n'
