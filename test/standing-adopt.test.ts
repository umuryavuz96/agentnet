// agentnet agents adopt (src/net/standingAdopt.ts): a standing agent with a setup of its own gets a file made from an identity,
// and nothing it has today gets lost. The dry run writes nothing.
import { beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Database } from "bun:sqlite";
import { keepEnv } from "./env-keep"; keepEnv(); // the agents folder the file sets goes back at its end

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-adopt-"));
const { adoptCommand, adoptPlan, applyAdopt, AdoptRefusal } = await import("../src/net/standingAdopt");
const { readDef, resolveDef } = await import("../src/net/agentEnv");
type Row = Parameters<typeof adoptPlan>[0] & {};

const SECRET = "made-up-value-7730";
const put = (p: string, x: unknown) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, typeof x === "string" ? x : JSON.stringify(x, null, 2) + "\n"); return p; };
let dir = "", work = "", envFile = "", oldDef = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "an-adopt-agents-")); process.env.AGENTNET_AGENTS_DIR = dir; process.env.AGENTNET_BRAINS_DIR = join(dir, "brains");
  work = mkdtempSync(join(tmpdir(), "an-adopt-work-"));
  put(join(dir, "base", "setup.json"), { permissions: { deny: ["Bash(sudo rm:*)"] } }); put(join(dir, "base", "rules.md"), "core rules");
  put(join(dir, "library", "skills", "tdd", "SKILL.md"), "---\nname: tdd\ndescription: Test first\n---\nx");
  put(join(dir, "library", "servers.json"), { house: { command: "h", keys: ["HOUSE_KEY"] }, telegram: { command: "t", keys: ["BOT_TOKEN"] } });
  put(join(dir, "types", "builder", "setup.json"), { description: "builds things", skills: ["tdd"], permissions: { allow: ["Bash(ls:*)"] } });
  put(join(dir, "brains", "builder.md"), "---\nname: builder\ndescription: A builder\nversion: 2\n---\nYou build small things.\n");
  // a type made only for the agent "helper"
  oldDef = put(join(dir, "types", "helper", "setup.json"), { description: "helps on chat", servers: ["house", "telegram"], keys: ["EXTRA_KEY"], permissions: { allow: ["Bash(pwd)"], deny: ["Bash(curl:*)"] }, settings: { autoMemoryDirectory: "$PROJECT_MEMORY" } });
  put(join(dir, "types", "helper", "rules.md"), "helper rules");
  envFile = put(join(dir, "keys.env"), `HOUSE_KEY=${SECRET}\nBOT_TOKEN=${SECRET}\nEXTRA_KEY=${SECRET}\n`);
});
const row = (x: Partial<Row> = {}): Row => ({
  id: "helper#1", name: "helper", standing: 1, env_def: JSON.stringify({ def: oldDef, env_file: envFile, work, from: work }),
  channel: JSON.stringify({ spec: "server:telegram", state: join(work, "chan"), env_file: envFile }), soul: null, model: "sonnet", effort: "high",
  compact_window: 150000, boss: "lead", project: work, job: null, ...x,
});
const refusal = (f: () => unknown) => { try { f(); } catch (e) { expect(e).toBeInstanceOf(AdoptRefusal); return (e as Error).message; } throw new Error("not refused"); };

test("an agent on the shared setup is refused, and the refusal says what is missing", () => {
  const m = refusal(() => adoptPlan(row({ env_def: null }), { identity: "builder" }));
  expect(m).toContain("runs on the shared setup"); expect(m).toContain("Missing: a setup of its own");
  expect(refusal(() => adoptPlan(row({ standing: 0 }), { identity: "builder" }))).toContain("no standing agent");
  expect(refusal(() => adoptPlan(null, {}))).toContain("no live agent");
});

test("the type made only for the agent becomes its own part; the dry run writes nothing and the table keeps everything", () => {
  const p = adoptPlan(row(), { identity: "builder" });
  expect(p.writes.map((w) => w.path)).toEqual([join(dir, "agents", "helper", "setup.json"), join(dir, "agents", "helper", "rules.md")]);
  const own = JSON.parse(p.writes[0]!.text);
  expect(own).toMatchObject({ identity: "builder", description: "helps on chat", servers: ["house", "telegram"], keys: ["EXTRA_KEY"], model: "sonnet", effort: "high", context_window: 150000, boss: "lead", project: work, env_file: envFile, channel: { spec: "server:telegram", state: join(work, "chan"), env_file: envFile } });
  expect(own.permissions).toEqual({ allow: ["Bash(ls:*)", "Bash(pwd)"], deny: ["Bash(curl:*)"] });
  expect(p.table.filter((r) => !r.ok)).toEqual([]);
  expect(p.table.find((r) => r.what === "skills")!.after).toBe("tdd"); // the identity adds; it takes nothing away
  expect(p.table.find((r) => r.what === "memory folder")!.after).toBe("$PROJECT_MEMORY");
  expect(JSON.stringify(p)).not.toContain(SECRET);
  expect(existsSync(join(dir, "agents"))).toBe(false);
});

test("an unknown identity is refused", () => {
  expect(refusal(() => adoptPlan(row(), { identity: "nobody" }))).toContain("does not exist");
});

test("an agent on types/<name> with no text <name> yet: that type folder is its identity, and its own file holds only its own part", () => {
  for (const o of [{}, { identity: "helper" }]) {
    const p = adoptPlan(row(), o);
    expect(p).toMatchObject({ identity: "helper", newIdentity: false, ownType: true });
    expect(p.writes.map((w) => w.path)).toEqual([join(dir, "agents", "helper", "setup.json")]); // types/helper and its rules.md stay as they are
    expect(JSON.parse(p.writes[0]!.text)).toEqual({ identity: "helper", description: "helps on chat", model: "sonnet", effort: "high", context_window: 150000, boss: "lead", project: work, env_file: envFile, channel: { spec: "server:telegram", state: join(work, "chan"), env_file: envFile } });
    expect(p.table.filter((r) => !r.ok)).toEqual([]);
    expect(p.table.find((r) => r.what === "rules and text")!.after).toContain("types/helper/rules.md");
    expect(p.table.find((r) => r.what === "rules and text")!.after).toContain("no identity text");
  }
});

test("--text adds the text to the type folder's identity: no 'exists already', and the setup of the type is not written", () => {
  const t = put(join(work, "notes", "who.md"), "You help people on chat.\n");
  const p = adoptPlan(row(), { text: t });
  expect(p).toMatchObject({ identity: "helper", newIdentity: false, ownType: true, newText: true });
  expect(p.writes.map((w) => w.path)).toEqual([join(dir, "brains", "helper.md"), join(dir, "agents", "helper", "setup.json")]);
  expect(p.writes[0]!.text).toBe('---\nname: helper\ndescription: "helps on chat"\nversion: 1\n---\nYou help people on chat.\n');
  expect(p.table.find((r) => r.what === "rules and text")!.after).toContain("identity text helper (new)");
  // once the text is there, the type folder with its text is the identity; a second text is refused
  put(join(dir, "brains", "helper.md"), "---\nname: helper\n---\nOld text.\n");
  expect(adoptPlan(row(), {})).toMatchObject({ identity: "helper", ownType: true, newText: false });
  expect(refusal(() => adoptPlan(row(), { text: t }))).toContain("the identity text helper exists already");
});

test("a brain it starts with today and no text after is a loss: the table says so and apply refuses", () => {
  const p = adoptPlan(row({ soul: "builder@v2" }), {});
  expect(p.identity).toBe("helper");
  const r = p.table.find((x) => x.what === "rules and text")!;
  expect(r.today).toContain("brain builder (system prompt)"); expect(r.ok).toBe(false);
  expect(refusal(() => applyAdopt(p, new Database(":memory:")))).toContain("would get lost: rules and text");
  expect(adoptPlan(row({ soul: "builder@v2" }), { identity: "builder" }).table.find((x) => x.what === "rules and text")!.ok).toBe(true); // its brain as the identity
});

test("apply on the type folder's identity: the start resolves the same, with the type's rules", () => {
  const d = new Database(":memory:");
  d.run("CREATE TABLE agents (id TEXT, name TEXT, standing INTEGER, env_def TEXT, channel TEXT, soul TEXT, model TEXT, effort TEXT, compact_window INTEGER, boss TEXT, project TEXT, job TEXT, archived_at INTEGER, gen INTEGER)");
  const r = row(); d.run("INSERT INTO agents VALUES (?,?,?,?,?,?,?,?,?,?,?,?,NULL,1)", [r.id, r.name, r.standing, r.env_def, r.channel, r.soul, r.model, r.effort, r.compact_window, r.boss, r.project, r.job]);
  const before = resolveDef(readDef(oldDef), { project: work, vars: {} });
  applyAdopt(adoptPlan(r, {}), d);
  const after = resolveDef(readDef(join(dir, "agents", "helper", "setup.json")), { project: work, vars: {} });
  expect(after.mcpServers).toEqual(before.mcpServers); expect(after.env.slice().sort()).toEqual(before.env.slice().sort());
  expect(after.permissions).toEqual(before.permissions); expect(after.settings).toEqual(before.settings);
  expect(after.rules).toEqual(before.rules);
  expect(readFileSync(oldDef, "utf8")).toContain("helps on chat"); // the type folder is not changed
});

test("--text makes a new identity from the work folder's CLAUDE.md and says that file is now double", () => {
  put(join(work, "CLAUDE.md"), "You help people on chat.\n");
  expect(adoptPlan(row(), { text: join(work, "CLAUDE.md") }).notes.join("\n")).toContain(`${join(work, "CLAUDE.md")} is now double`); // the text added to types/helper
  const p = adoptPlan(row(), { text: join(work, "CLAUDE.md"), identity: "chat-helper" });
  expect(p.newIdentity).toBe(true);
  expect(p.writes.map((w) => w.path)).toContain(join(dir, "brains", "chat-helper.md"));
  expect(p.writes.find((w) => w.path.endsWith("chat-helper.md"))!.text).toBe('---\nname: chat-helper\ndescription: "helps on chat"\nversion: 1\n---\nYou help people on chat.\n');
  expect(JSON.parse(p.writes.find((w) => w.path === join(dir, "types", "chat-helper", "setup.json"))!.text)).toEqual({ description: "helps on chat" });
  expect(p.notes.join("\n")).toContain(`${join(work, "CLAUDE.md")} is now double`);
});

test("apply writes the files, points the row at the new file and keeps the old files; the start resolves the same", () => {
  const d = new Database(":memory:");
  d.run("CREATE TABLE agents (id TEXT, name TEXT, standing INTEGER, env_def TEXT, channel TEXT, soul TEXT, model TEXT, effort TEXT, compact_window INTEGER, boss TEXT, project TEXT, job TEXT, archived_at INTEGER, gen INTEGER)");
  const r = row(); d.run("INSERT INTO agents VALUES (?,?,?,?,?,?,?,?,?,?,?,?,NULL,1)", [r.id, r.name, r.standing, r.env_def, r.channel, r.soul, r.model, r.effort, r.compact_window, r.boss, r.project, r.job]);
  const before = resolveDef(readDef(oldDef), { project: work, vars: {} });
  applyAdopt(adoptPlan(r, { identity: "builder" }), d);
  const file = join(dir, "agents", "helper", "setup.json"), e = JSON.parse((d.query("SELECT env_def FROM agents").get() as { env_def: string }).env_def);
  expect(e).toEqual({ def: file, env_file: envFile, work, from: work });
  expect(existsSync(oldDef)).toBe(true); expect(readFileSync(join(dir, "agents", "helper", "rules.md"), "utf8")).toBe("helper rules");
  const after = resolveDef(readDef(file), { project: work, vars: {} });
  expect(Object.keys(after.mcpServers).sort()).toEqual(Object.keys(before.mcpServers).sort());
  expect(after.env.slice().sort()).toEqual(before.env.slice().sort());
  for (const k of ["allow", "deny"] as const) for (const x of (before.permissions as unknown as Record<string, string[]>)[k] ?? []) expect((after.permissions as unknown as Record<string, string[]>)[k]).toContain(x);
  // a second adopt is refused: the file exists
  expect(refusal(() => adoptPlan({ ...r, env_def: JSON.stringify({ def: oldDef }) }, { identity: "builder" }))).toContain("exists already");
});

test("the command: --dry-run opens the database read only and changes nothing", async () => {
  const f = join(mkdtempSync(join(tmpdir(), "an-adopt-db-")), "agentnet.db"), d = new Database(f);
  d.run("CREATE TABLE agents (id TEXT, name TEXT, standing INTEGER, env_def TEXT, channel TEXT, soul TEXT, model TEXT, effort TEXT, compact_window INTEGER, boss TEXT, project TEXT, job TEXT, archived_at INTEGER, gen INTEGER)");
  const r = row(); d.run("INSERT INTO agents VALUES (?,?,?,?,?,?,?,?,?,?,?,?,NULL,1)", [r.id, r.name, r.standing, r.env_def, r.channel, r.soul, r.model, r.effort, r.compact_window, r.boss, r.project, r.job]); d.close();
  const modes: boolean[] = [], logs: string[] = [], log = console.log; console.log = (s: string) => logs.push(s);
  try { expect(await adoptCommand(["helper", "--identity", "builder", "--dry-run"], (ro) => { modes.push(ro); return new Database(f, ro ? { readonly: true } : {}); })).toBe(0); } finally { console.log = log; }
  expect(modes).toEqual([true]);
  expect(logs.join("\n")).toContain("Dry run: nothing is written."); expect(logs.join("\n")).toContain("| servers | house, telegram | house, telegram | yes |");
  expect(existsSync(join(dir, "agents"))).toBe(false);
  expect(JSON.parse((new Database(f, { readonly: true }).query("SELECT env_def FROM agents").get() as { env_def: string }).env_def).def).toBe(oldDef);
});

test("apply refuses and writes nothing when a row of the table is lost", () => {
  const p = adoptPlan(row(), { identity: "builder" }); p.table.push({ what: "servers", today: "x", after: "-", ok: false, same: false });
  expect(refusal(() => applyAdopt(p, new Database(":memory:")))).toContain("would get lost: servers");
  expect(existsSync(join(dir, "agents"))).toBe(false);
});
