// Antigravity, connect only: the Connections page lists it and says how to install it. It has no Runtime yet (its transcript, hook and usage
// shapes are unknown until a signed-in run), so an agent cannot start on it. Connect.program names the CLI the row checks.
import { join } from "node:path";
import { ROOT } from "../core/config";
import type { Connect } from "./connect";

export const ANTIGRAVITY_KIND = "antigravity";
export const ANTIGRAVITY_BIN = "agy";

/** No route runs agy: its status is unknown until the probe ticket AGENT-1232 says how to read it. The sign-in itself runs in Terminal for now (no `browser` command, so a start gives 501). */
export const antigravityConnect: Connect = {
  kind: ANTIGRAVITY_KIND,
  label: "Antigravity",
  program: ANTIGRAVITY_BIN,
  install: { command: "brew install --cask antigravity-cli", url: "https://antigravity.google/docs/getting-started" },
  methods: [{ kind: "oauth-browser", label: "Sign in with Google", hint: "Run agy once in Terminal and sign in. agentnet reads the login.", manual: true }],
  home: () => join(ROOT, "accounts", "antigravity-main"),
  env: () => ({}),
  status: {
    // agy hangs with no terminal (seen 2026-12-15); the probe ticket AGENT-1232 settles how to read its sign-in
    argv: null,
    parse: () => ({ connected: null, account: null }),
  },
  disconnect: false,
};
