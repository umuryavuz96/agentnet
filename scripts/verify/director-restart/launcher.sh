#!/bin/sh
# Stand-in for the owner's launcher. The real one gets its environment from the director's setup (def): the agent token file,
# AGENTNET_URL, AGENTNET_MOD. Here the first start joins once and keeps the exports, as the setup does for every later start.
# Then it starts claude with a development channel and passes its arguments on.
SAVED="$AGENTNET_HOME/director/launcher-env"
if [ ! -f "$SAVED" ]; then
  export AGENTNET_URL="http://127.0.0.1:$AGENTNET_PORT/api/v1/agentnet" AGENTNET_ROOT_TOKEN_FILE="$AGENTNET_HOME/run/root.token"
  "$DR_REPO/scripts/agentnet-join.sh" root Director "$PWD" > "$SAVED" || exit 1
fi
eval "$(cat "$SAVED")"
exec claude --dangerously-load-development-channels server:telegram --plugin-dir "$AGENTNET_MOD" "$@"
