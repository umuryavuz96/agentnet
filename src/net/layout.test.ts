// Move 7 step 1 (G1035): the new layout functions return today's paths. Nothing moves: every row compares a new function with the old helper.
import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-lay-"));
process.env.AGENTNET_HOMES = join(realpathSync(mkdtempSync(join(tmpdir(), "an-lay-h-"))), "homes");
const { Database } = await import("bun:sqlite"), { useDatabase, db } = await import("../core/db");
const st = await import("./store"), rt = await import("./routes"), ah = await import("./agentHome"), ac = await import("./agent-config");
const { ROOT } = await import("../core/config"), lay = await import("../core/layout"), { projectDir } = await import("../runtime/claude");
useDatabase(new Database(":memory:")); st._reset();

// layout A: agents/<name>/claude. layout B: <homes>/agents/<type>/<name>/current/{config,repo|work}. The director: layout A, name "director".
const B = "lay-b", BW = "lay-bw", A = "lay-a", DIR = "director";
for (const n of [A, B, BW]) rt.createAgent({ name: n, job: "j", by: "t" });
const place = (n: string, kids: string[]) => { const home = ah.makeHome(n); for (const k of kids) mkdirSync(join(home, k), { recursive: true }); db().run("UPDATE agents SET env_def = ? WHERE name = ?", [JSON.stringify({ dir: join(home, "config"), work: join(home, kids.includes("repo") ? "repo" : "work") }), n]); return home; };
const homeB = place(B, ["config", "repo"]), homeBW = place(BW, ["config", "work"]);
// The test ROOT is shared by every file of one run: what this file makes there (an account secret, a complete base) must go again, or
// usesOwnDir() holds for the files after it (director.test.ts then takes the own-dir branch).
const made = [join(ROOT, "accounts", "main", "oauth-token"), join(ac.baseDir(), ".complete")].filter((f) => !existsSync(f));
for (const f of made) { mkdirSync(join(f, ".."), { recursive: true }); writeFileSync(f, "x"); }
afterAll(() => { for (const f of made) rmSync(f, { force: true }); });
for (const n of [A, DIR]) mkdirSync(ac.agentConfigDir(n), { recursive: true });

test("providerDir equals agentConfigDir for layout A and the director, byte for byte", () => {
  for (const n of [A, DIR, "never-made"]) expect(lay.providerDir(n, "claude-code")).toBe(ac.agentConfigDir(n));
  expect(lay.providerDir(A, "claude-code")).toBe(join(ROOT, "agents", A, "claude"));
});
test("providerDir equals ownConfigDir for layout B (a home is given)", () => {
  for (const [n, home] of [[B, homeB], [BW, homeBW]] as const) { expect(lay.providerDir(n, "claude-code", { home })).toBe(ac.ownConfigDir(n)); expect(lay.providerDir(n, "claude-code", { home })).toBe(join(ah.agentHome(n), "config")); }
});
test("agentnetDir equals agentDir (token, records) for every layout", () => {
  for (const n of [A, B, BW, DIR]) { expect(lay.agentnetDir(n)).toBe(lay.agentDir(n)); expect(lay.agentTokenFile(n)).toBe(join(lay.agentnetDir(n), "token")); }
});
test("workDir equals the folder an agent starts in: repo, work, or none (layout A, director)", () => {
  expect(lay.workDir(B, { home: homeB })).toBe(join(ah.agentHome(B), "repo"));
  expect(lay.workDir(BW, { home: homeBW })).toBe(join(ah.agentHome(BW), "work"));
  expect(lay.workDir(B, { home: homeB })).toBe(ac.workDirOf(B)!);
  expect(lay.workDir(BW, { home: homeBW })).toBe(ac.workDirOf(BW)!);
  expect(lay.workDir(A)).toBeNull(); expect(lay.workDir(DIR)).toBeNull(); expect(ac.workDirOf(A)).toBeUndefined();
});
test("providerDir: each kind has its own folder, and the first kind keeps its path", () => {
  expect(lay.providerDir(A, "other")).toBe(join(ROOT, "agents", A, "other"));
  expect(lay.providerDir(A, "other")).not.toBe(lay.providerDir(A, "claude-code"));
  expect(lay.providerDir(B, "other", { home: homeB })).toBe(join(homeB, "other-config"));
  expect(lay.providerDir(B, "other", { home: homeB })).not.toBe(lay.providerDir(B, "claude-code", { home: homeB }));
});
test("ownTranscriptDeny names the folder of its kind", () => {
  expect(ac.ownTranscriptDeny(A, "other")).not.toEqual(ac.ownTranscriptDeny(A, "claude-code"));
  expect(ac.ownTranscriptDeny(A, "other").every((x) => x.includes("/agents/" + A + "/other/"))).toBe(true);
});
test("ownTranscriptDeny: the default and the explicit layout-B form are the same strings as built from providerDir", () => {
  const rel = (d: string, root: string) => d.slice(root.length + 1);
  expect(ac.ownTranscriptDeny(A)).toEqual(ac.ownTranscriptDeny(A, "claude-code", rel(lay.providerDir(A, "claude-code"), ROOT)));
  const homes = ah.homesDir();
  expect(ac.ownTranscriptDeny(B, "claude-code", rel(lay.providerDir(B, "claude-code", { home: homeB }), homes), homes)).toEqual(["projects/**", "sessions/**"].flatMap((r) => [join(homes, rel(homeB, homes), "config", r)]).flatMap((p) => [`Edit(//${p.slice(1)})`, `Write(//${p.slice(1)})`]));
});
test("the transcript path (so --resume) is the same through the new functions as through the old helpers: layout A, layout B, director", () => {
  const cwd = "/some/work/dir", slug = cwd.replace(/[^a-zA-Z0-9]/g, "-");
  // layout B: the runtime's projectDir reads configDirOf (the row's dir); the new path must be the same folder
  for (const [n, home] of [[B, homeB], [BW, homeBW]] as const) expect(join(lay.providerDir(n, "claude-code", { home }), "projects", slug)).toBe(projectDir(cwd, n));
  // layout A and the director: configDirOf answers agents/<name>/claude when the account has a secret and the base is complete
  for (const n of [A, DIR]) { expect(ac.configDirOf({ name: n, account: "main" })).toBe(ac.agentConfigDir(n)); expect(join(lay.providerDir(n, "claude-code"), "projects", slug)).toBe(join(ac.configDirOf({ name: n, account: "main" }), "projects", slug)); }
  expect(join(lay.providerDir(A, "claude-code"), "projects", slug)).toBe(projectDir(cwd, A)); // the runtime reads the row, which has the default account
});
test("the small path helpers return the joins they replace, and the env name is the old one", async () => {
  const cd = "/c/dir", home = "/u/home";
  expect(lay.transcriptsDir(cd)).toBe(join(cd, "projects"));
  expect(lay.sessionsDir(cd)).toBe(join(cd, "sessions"));
  expect(lay.claudeStateFile(cd)).toBe(join(cd, ".claude.json"));
  expect(lay.userStateFile(home)).toBe(join(home, ".claude.json"));
  expect(lay.defaultConfigDir(home)).toBe(join(home, ".claude"));
  expect(lay.projectClaudeDir("/p", "skills", "x")).toBe(join("/p", ".claude", "skills", "x"));
  expect((await import("../runtime/claudeEnv")).CONFIG_DIR_ENV).toBe("CLAUDE_CONFIG_DIR");
});
test("providerDir reads the folder names of a registered adapter, not a kind name", () => {
  lay.registerProviderDirs("dirs-kind", { agent: "own", home: "own-home" });
  expect(lay.providerDir(A, "dirs-kind")).toBe(join(ROOT, "agents", A, "own"));
  expect(lay.providerDir(B, "dirs-kind", { home: homeB })).toBe(join(homeB, "own-home"));
});
