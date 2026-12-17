import { expect, test } from "bun:test";
import "../src/runtime/index";
import { loginEnv, parseAuthStatus } from "../src/runtime/claudeLogin";
import { keychainItem } from "../src/runtime/claudeUsageApi";

test("parseAuthStatus: signed in with an end date (ISO or epoch), signed out, and output that is not its JSON", () => {
  expect(parseAuthStatus('{"loggedIn": true, "authMethod": "claude.ai", "loginExpiresAt": "2026-12-23T10:00:00Z"}', 5)).toEqual({ signedIn: true, until: Date.parse("2026-12-23T10:00:00Z"), at: 5, who: null });
  expect(parseAuthStatus('Warning\n{"loggedIn": true, "loginExpiresAt": 1797998400}', 5)?.until).toBe(1797998400000);
  expect(parseAuthStatus('{"loggedIn": false, "authMethod": "none", "loginExpiresAt": null}', 5)).toEqual({ signedIn: false, until: null, at: 5, who: null });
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

test("the service's own calls use the default account's sign-in folder, and the CLI's own login without one", async () => {
  const { serviceEnv, markLogin, loginDir } = await import("../src/runtime/claudeLogin");
  const { mkdtempSync, mkdirSync, rmSync } = await import("node:fs"), { tmpdir } = await import("node:os"), { join } = await import("node:path");
  const root = mkdtempSync(join(tmpdir(), "an-svc-"));
  try {
    expect(serviceEnv(root).CLAUDE_CONFIG_DIR).toBe(process.env.CLAUDE_CONFIG_DIR);
    mkdirSync(join(root, "accounts", "main", "claude"), { recursive: true }); markLogin("main", root);
    expect(serviceEnv(root)).toMatchObject({ CLAUDE_CONFIG_DIR: loginDir("main", root), AGENTNET_TOKEN_FILE: "", AGENTNET_AGENT: "" });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("the model picker's reader uses the same folder; an agent's own sign-in and a home without one are left alone", async () => {
  const { mkdtempSync, mkdirSync, rmSync, realpathSync } = await import("node:fs"), { tmpdir } = await import("node:os"), { join } = await import("node:path");
  const { markLogin, loginDir } = await import("../src/runtime/claudeLogin");
  const root = realpathSync(mkdtempSync(join(tmpdir(), "an-pick-"))), script = join(import.meta.dir, "..", "scripts", "router-complexity.py");
  const ask = (env: string) => JSON.parse(Bun.spawnSync(["python3", "-c", `import importlib.util as u,json,sys\ns=u.spec_from_file_location("r",sys.argv[1]);m=u.module_from_spec(s);s.loader.exec_module(m)\nprint(json.dumps(m.login_env(sys.argv[2],json.loads(sys.argv[3]))))`, script, root, env]).stdout.toString());
  try {
    expect(ask("{}")).toEqual({});
    mkdirSync(join(root, "accounts", "main", "claude"), { recursive: true }); markLogin("main", root);
    expect(ask("{}")).toEqual({ CLAUDE_CONFIG_DIR: loginDir("main", root) });
    mkdirSync(join(root, "accounts", "old", "claude"), { recursive: true }); markLogin("main", root, join(root, "accounts", "old", "claude"));
    expect(ask("{}")).toEqual({ CLAUDE_CONFIG_DIR: loginDir("main", root) }); expect(loginDir("main", root)).toContain("/old/");
    expect(ask('{"CLAUDE_SECURESTORAGE_CONFIG_DIR":"/x"}')).toEqual({});
  } finally { rmSync(root, { recursive: true, force: true }); }
});
