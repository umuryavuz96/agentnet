import { expect, test } from "bun:test";
import { keychainItem, loginEnv, parseAuthStatus } from "../src/runtime/claudeLogin";

test("parseAuthStatus: signed in with an end date (ISO or epoch), signed out, and output that is not its JSON", () => {
  expect(parseAuthStatus('{"loggedIn": true, "authMethod": "claude.ai", "loginExpiresAt": "2026-12-23T10:00:00Z"}', 5)).toEqual({ signedIn: true, until: Date.parse("2026-12-23T10:00:00Z"), at: 5 });
  expect(parseAuthStatus('Warning\n{"loggedIn": true, "loginExpiresAt": 1797998400}', 5)?.until).toBe(1797998400000);
  expect(parseAuthStatus('{"loggedIn": false, "authMethod": "none", "loginExpiresAt": null}', 5)).toEqual({ signedIn: false, until: null, at: 5 });
  expect(parseAuthStatus("Not logged in")).toBeNull();
});

test("keychainItem: Claude Code's item name of a config folder (sha256 of the path, first 8 hex)", () => {
  expect(keychainItem("/x/accounts/work/claude")).toMatch(/^Claude Code-credentials-[0-9a-f]{8}$/);
  expect(keychainItem("/a")).not.toBe(keychainItem("/b"));
});

test("loginEnv: the folder and plain variables only, never a token or the caller's config folder", () => {
  const e = loginEnv("/x/claude", { PATH: "/bin", HOME: "/h", CLAUDE_CODE_OAUTH_TOKEN: "t", CLAUDE_CONFIG_DIR: "/other", AGENTNET_TOKEN_FILE: "/f" });
  expect(e).toEqual({ PATH: "/bin", HOME: "/h", CLAUDE_CONFIG_DIR: "/x/claude", NO_COLOR: "1" });
});
