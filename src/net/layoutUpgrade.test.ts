// G1087: an install with the old layout (tokens, claude/base/settings.json, no ~/.agents) gets safe defaults from code and one boot step.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rmSync } from "node:fs";
import { ROOT } from "../core/config";
import { spawnSettings } from "../runtime/channelPlugins";
import { Database } from "bun:sqlite";
import { db, useDatabase } from "../core/db";
import { agentTokenFile } from "../core/layout";
import "./director"; // load order: director first (routes <-> director import cycle)
import * as st from "./store";
import { buildEnv, chromeSeat } from "./agent-config";
import { defaultDef } from "./agentEnv";
import { markLogin } from "../runtime/claudeLogin";
import { authCommand, directorCommand } from "./director";
import { postUpdateNotice, runPostUpdate } from "./postUpdate";
import { layoutNotice, upgradeLayout } from "./layoutUpgrade";

const keep = Object.fromEntries(["AGENTNET_CLAUDE_HOME", "AGENTNET_AGENTS_DIR", "AGENTNET_HOMES"].map((k) => [k, process.env[k]]));
const t = mkdtempSync(join(tmpdir(), "an-lu-")), agents = join(t, "agents"), homes = join(t, "homes", "agents"), project = join(t, "app");
const TOKENS = ["tok-alpha-4f8a1c9e77d2", "tok-bravo-0b6e53a2c8f1"], sha = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
const tree = (d: string): string[] => (existsSync(d) ? readdirSync(d, { withFileTypes: true }).flatMap((e) => { const p = join(d, e.name); return e.isDirectory() ? [`${p} d`, ...tree(p)] : [`${p} ${lstatSync(p).mtimeMs}`]; }) : []);
const put = (f: string, s: string) => { mkdirSync(join(f, ".."), { recursive: true }); writeFileSync(f, s, { mode: 0o600 }); };

beforeAll(() => {
  process.env.AGENTNET_CLAUDE_HOME = join(t, ".claude"); process.env.AGENTNET_AGENTS_DIR = agents; process.env.AGENTNET_HOMES = homes; // no ~/.agents here: the old shape
  mkdirSync(project, { recursive: true }); useDatabase(new Database(":memory:")); st._reset(); st.ensureSchema();
  ["a1", "a2"].forEach((n, i) => { put(agentTokenFile(n), TOKENS[i]!); db().run("INSERT INTO agents (id, name, gen, spawned_at) VALUES (?, ?, 1, 1)", [n, n]); });
  put(join(ROOT, "claude", "base", "settings.json"), JSON.stringify({ hooks: { Stop: [] }, model: "old" }));
});
afterAll(() => { for (const [k, v] of Object.entries(keep)) if (v === undefined) delete process.env[k]; else process.env[k] = v; });

test("a home with no account secret: no type setup, safe defaults on the shared path, notice names the sign-in", () => {
  expect(existsSync(join(ROOT, "accounts", "main", "oauth-token"))).toBe(false);
  expect(defaultDef("web-dev")).toBeNull(); // the shared path
  const s = JSON.parse(spawnSettings(join(t, ".claude"), true, undefined, false));
  expect(s.disableClaudeAiConnectors).toBe(true); expect(s.syncClaudeAiSkills).toBe(false); expect(s.syncClaudeAiPlugins).toBe(false);
  expect(s.disableDeepLinkRegistration).toBe("disable"); expect(s.env.DISABLE_AUTOUPDATER).toBe("1");
  expect(JSON.parse(spawnSettings(join(t, ".claude"), true, undefined, true)).disableClaudeAiConnectors).toBeUndefined(); // an own setup carries its own
  expect(upgradeLayout().ran).toBe(true);
  const m = JSON.parse(readFileSync(join(ROOT, "data", "layout-v2.json"), "utf8"));
  expect(m.signin).toBe(false);
  expect(layoutNotice()).toBe(`2 agents move to the new layout after you sign in to Claude (Connections). Until then they use the shared setup with safe defaults. Backup: ${m.backup}. Your old shared settings file is kept and not used for new agents.`);
  rmSync(join(ROOT, "data", "layout-v2.json")); rmSync(join(ROOT, "backups"), { recursive: true }); for (const d of ["base", "types", "library"]) rmSync(join(agents, d), { recursive: true }); // the later tests run the step again, with an account
  put(join(ROOT, "accounts", "main", "oauth-token"), "made-up\n");
});

test("the type is the default with no file written by hand", () => {
  expect(defaultDef("web-dev")).toBe(join(agents, "types", "web-dev", "setup.json"));
});

test("a type with no setup.json builds with the safe defaults", () => {
  const def = defaultDef("web-dev")!, b = buildEnv("a1", { def, project, vars: {} });
  expect(b.missing).toEqual([]);
  const s = JSON.parse(readFileSync(join(b.dir, "settings.json"), "utf8"));
  expect(s.disableClaudeAiConnectors).toBe(true); expect(s.env.DISABLE_AUTOUPDATER).toBe("1");
  expect(chromeSeat()).not.toBe(b.dir);
});

test("upgradeLayout: backup first, folders, marker, notice; tokens untouched", () => {
  const before = TOKENS.map((v, i) => sha(readFileSync(agentTokenFile(`a${i + 1}`))));
  const r = upgradeLayout(); expect(r.ran).toBe(true);
  const m = JSON.parse(readFileSync(join(ROOT, "data", "layout-v2.json"), "utf8"));
  expect(m.migrated).toBe(2); expect(existsSync(m.backup)).toBe(true); expect(m.backup).toStartWith(join(ROOT, "backups", "layout-"));
  expect(existsSync(join(m.backup, "agentnet.db"))).toBe(true); expect(existsSync(join(m.backup, "settings.json"))).toBe(true);
  for (const d of ["base", "types", "library"]) expect(statSync(join(agents, d)).mode & 0o777).toBe(0o700);
  expect(statSync(join(agents, "base")).birthtimeMs).toBeGreaterThanOrEqual(statSync(m.backup).birthtimeMs); // the backup came first
  expect(existsSync(join(agents, "base", "setup.json"))).toBe(false); // no setup file is written
  expect(TOKENS.map((v, i) => sha(readFileSync(agentTokenFile(`a${i + 1}`))))).toEqual(before);
  for (const f of readdirSync(m.backup)) { const buf = readFileSync(join(m.backup, f)); for (const v of TOKENS) expect(buf.includes(v)).toBe(false); }
  expect(JSON.parse(readFileSync(join(m.backup, "manifest.json"), "utf8")).agents.map((a: { name: string; sha256: string }) => [a.name, a.sha256])).toEqual([["a1", before[0]], ["a2", before[1]]]);
  runPostUpdate({ deps: { director: () => null } });
  expect(postUpdateNotice({ director: () => null })!.changes).toContain(`Migrated 2 agents to the new layout. Backup: ${m.backup}. Your old shared settings file is kept and not used for new agents.`);
});

test("a second run changes nothing", () => {
  const before = [...tree(ROOT), ...tree(agents), ...tree(homes)].filter((l) => !l.includes("/logs/") && !l.endsWith(".db d") && !/agentnet\.db/.test(l));
  expect(upgradeLayout().ran).toBe(false);
  expect([...tree(ROOT), ...tree(agents), ...tree(homes)].filter((l) => !l.includes("/logs/") && !l.endsWith(".db d") && !/agentnet\.db/.test(l))).toEqual(before);
});

// Root #20500: a spawn that names an account never runs on another one. No secret for "work": refused, not the owner's own sign-in.
test("a spawn that names an account with no secret is refused and the error says to connect it", () => {
  expect(existsSync(join(ROOT, "accounts", "work", "oauth-token"))).toBe(false);
  let msg = ""; try { defaultDef("web-dev", "work"); } catch (e) { msg = (e as Error).message; }
  expect(msg).toContain('"work"'); expect(msg).toContain("connect it in Connections");
});
test("an account with a secret gives its setup, and a spawn that names no account still uses the default", () => {
  put(join(ROOT, "accounts", "work", "oauth-token"), "made-up\n");
  expect(defaultDef("web-dev", "work")).toBe(join(agents, "types", "web-dev", "setup.json"));
  expect(defaultDef("web-dev")).toBe(join(agents, "types", "web-dev", "setup.json"));
  rmSync(join(ROOT, "accounts", "work"), { recursive: true });
});
// 16 Dec: main became a normal sign-in (no stored token) and each default spawn lost its setup and went to ~/.claude.
test("a normal sign-in counts: a default spawn gets its setup, and the director is asked about the login folder", () => {
  const main = join(ROOT, "accounts", "main"), work = join(ROOT, "accounts", "work"), cfg = join(ROOT, "config", "director.json");
  rmSync(main, { recursive: true, force: true }); expect(defaultDef("web-dev")).toBeNull();
  try {
    for (const [id, d] of [["main", main], ["work", work]] as const) { mkdirSync(join(d, "claude"), { recursive: true }); markLogin(id); }
    for (const id of ["main", "work"]) expect(defaultDef("web-dev", id)).toBe(join(agents, "types", "web-dev", "setup.json"));
    // no setup: the director keeps the shared folder and takes only the login of the connected account
    const login = `CLAUDE_SECURESTORAGE_CONFIG_DIR='${join(main, "claude")}' `;
    expect(authCommand()).toBe(`${login}claude auth status`); expect(directorCommand("/tmp/x")).toContain(`&& ${login}claude --plugin-dir`);
    const def = join(agents, "types", "root", "setup.json"); put(def, JSON.stringify({ account: "main" })); put(cfg, JSON.stringify({ def }));
    expect(directorCommand("/tmp/x")).not.toContain("SECURESTORAGE"); // its setup names the account
    expect(authCommand()).toBe(`CLAUDE_CONFIG_DIR='${join(main, "claude")}' claude auth status`);
  } finally { for (const p of [main, work, cfg]) rmSync(p, { recursive: true, force: true }); }
});
