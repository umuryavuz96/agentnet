// AGENT-1177: the agent window shows all that an agent really has, with the source of each thing: every agent (the base), its identity,
// the agent itself, its work folder, or agentnet. Read from the files, so a stopped agent shows the same. Names only, never a key's value.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { LOOP, fetchAsRoot } from "./helpers";

const KEEP = ["AGENTNET_AGENTS_DIR", "AGENTNET_BRAINS_DIR", "AGENTNET_HOMES"] as const, was = Object.fromEntries(KEEP.map((k) => [k, process.env[k]]));
afterAll(() => { for (const k of KEEP) { if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k]; } }); // bun runs all test files in one process: the next file gets its values back
process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-has-"));
const { buildApp, makeFetch } = await import("../src/server");
{ const { Database } = await import("bun:sqlite"); const { useDatabase } = await import("../src/core/db"); useDatabase(new Database(":memory:")); (await import("../src/net/store"))._reset(); }
const f = await fetchAsRoot(makeFetch(buildApp()));
const SECRET = "made-up-value-7731";
const get = async (path: string) => {
  const r = await f(new Request(`http://x${path}`), LOOP), text = await r.text();
  expect(text).not.toContain(SECRET); // no value of a key or of a program's settings in any answer
  return { status: r.status, json: JSON.parse(text) as any };
};
const put = (p: string, x: unknown) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, typeof x === "string" ? x : JSON.stringify(x, null, 2) + "\n"); return p; };
let dir = "", homes = "", work = "", mem = "";
const skill = (at: string, name: string, about: string) => put(join(at, name, "SKILL.md"), `---\nname: ${name}\ndescription: ${about}\n---\nx`);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "an-has-agents-")); process.env.AGENTNET_AGENTS_DIR = dir; process.env.AGENTNET_BRAINS_DIR = join(dir, "brains");
  homes = join(mkdtempSync(join(tmpdir(), "an-has-homes-")), "homes"); process.env.AGENTNET_HOMES = homes;
  work = join(homes, "helper", "work"); mem = join(dir, "mem");
  put(join(dir, "base", "setup.json"), { permissions: { deny: ["Bash(sudo rm:*)"] }, settings: { autoMemoryDirectory: "$PROJECT_MEMORY", enabledPlugins: { "tidy@market": true, "loud@market": false } } });
  put(join(dir, "base", "rules.md"), "rules for every agent");
  skill(join(dir, "library", "skills"), "tdd", "Test first");
  put(join(dir, "library", "servers.json"), { house: { command: "h", label: "The house tools" } });
  put(join(dir, "types", "builder", "setup.json"), { skills: ["tdd"], servers: ["house"] });
  put(join(dir, "types", "builder", "rules.md"), "builder rules");
  put(join(dir, "brains", "builder.md"), "---\nname: builder\ndescription: A builder\nversion: 2\n---\nYou build small things.\n");
  put(join(dir, "agents", "helper", "setup.json"), { identity: "builder", project: work });
  put(join(dir, "agents", "helper", "rules.md"), "helper rules");
  // its work folder: what Claude Code reads there on top of its own folder
  put(join(work, "CLAUDE.md"), "work folder text");
  put(join(work, ".claude", "rules", "web.md"), "---\npaths: web/**\n---\nweb rules");
  put(join(work, "CLAUDE.local.md"), "local text");
  skill(join(work, ".claude", "skills"), "pasta", "Cooks pasta");
  skill(join(work, ".claude", "skills"), "tdd", "Another test first");
  put(join(work, ".mcp.json"), { mcpServers: { house: { command: "x", env: { TOKEN: SECRET } }, notes: { command: "n" } } });
  put(join(work, ".claude", "settings.json"), { permissions: { deny: ["Bash(rm -rf:*)"] }, enabledPlugins: { "recall@market": true }, hooks: { Stop: [{ hooks: [{ type: "command", command: "python3 /x/done.py" }] }] }, env: { PASS: SECRET } });
});

test("a stopped agent: what its work folder gives, each with its source; what loses to one of the same name says which one is used", async () => {
  const { status, json } = await get("/v1/panel/standing/helper");
  expect(status).toBe(200);
  const has = json.has;
  expect(has.work).toBe(work);
  expect(has.skills).toEqual([
    { name: "pasta", from: "work", about: "Cooks pasta", path: join(work, ".claude", "skills", "pasta") },
    { name: "tdd", from: "work", about: "Another test first", path: join(work, ".claude", "skills", "tdd") },
  ]);
  expect(has.servers.map((s: any) => [s.name, s.from])).toEqual([["house", "work"], ["notes", "work"]]);
  // a skill of its own folder wins over the work folder's; a program of the work folder wins over its own folder's
  expect(has.lost).toEqual([{ kind: "skills", name: "tdd", from: "work", used: "identity" }, { kind: "servers", name: "house", from: "identity", used: "work" }]);
  expect(has.plugins.map((p: any) => [p.name, p.from])).toEqual([["tidy", "base"], ["recall", "work"], ["agentnet", "agentnet"]]);
  expect(has.permissions.deny).toContainEqual({ name: "Bash(rm -rf:*)", from: "work" });
  expect(has.permissions.deny.some((r: any) => r.from === "agentnet")).toBe(true);
  expect(has.hooks).toEqual([{ event: "Stop", run: "done.py", from: "work" }]);
  // the real totals: base, identity, agent and work folder, without the one that loses
  expect(has.counts).toEqual({ skills: 2, connections: 0, programs: 2 });
});

test("every text it reads, in the order it reads them, with its source; a rule for some files says when", async () => {
  const t = (await get("/v1/panel/standing/helper")).json.has.texts.map((x: any) => [x.part, x.from, x.text.trim(), x.when ?? ""]);
  expect(t).toEqual([
    ["base-rules", "base", "rules for every agent", ""],
    ["identity", "identity", expect.stringContaining("You build small things."), ""],
    ["identity-rules", "identity", "builder rules", ""],
    ["rules", "agent", "helper rules", ""],
    ["work", "work", "work folder text", ""],
    ["work", "work", expect.stringContaining("web rules"), "when a file it is for is read"],
    ["work", "work", "local text", ""],
  ]);
});

test("memory: the base's project memory, an identity's folder, and MEMORY.md as a text it reads", async () => {
  let m = (await get("/v1/panel/standing/helper")).json.has.memory;
  expect(m).toMatchObject({ kind: "project", from: "base", file: false });
  put(join(dir, "types", "builder", "setup.json"), { skills: ["tdd"], servers: ["house"], settings: { autoMemoryDirectory: mem } });
  put(join(mem, "MEMORY.md"), "- a fact");
  const h = (await get("/v1/panel/standing/helper")).json.has;
  expect(h.memory).toEqual({ kind: "folder", path: mem, from: "identity", file: true });
  expect(h.texts.at(-1)).toMatchObject({ part: "memory", from: "identity", path: join(mem, "MEMORY.md"), text: "- a fact" });
});

test("its own version of the identity's text is the text it reads, from the agent", async () => {
  put(join(dir, "agents", "helper", "identity.md"), "my own version");
  const t = (await get("/v1/panel/standing/helper")).json.has.texts;
  expect(t[1]).toMatchObject({ part: "own", from: "agent", text: "my own version" });
});

test("a new agent with nothing: no work folder yet, only what the base and its identity give", async () => {
  put(join(dir, "agents", "fresh", "setup.json"), { identity: "builder" });
  const has = (await get("/v1/panel/standing/fresh")).json.has;
  expect(has.work).toBeNull();
  expect(has.skills).toEqual([]); expect(has.servers).toEqual([]); expect(has.lost).toEqual([]);
  expect(has.texts.map((x: any) => x.part)).toEqual(["base-rules", "identity", "identity-rules", "rules"]);
  expect(has.texts.at(-1)).toMatchObject({ part: "rules", from: "agent", text: "" }); // its own rules: empty, to write
  expect(has.counts).toEqual({ skills: 1, connections: 0, programs: 1 });
});

test("the identity and the base say the same for what comes from below", async () => {
  const i = (await get("/v1/panel/identities/builder/setup")).json.has;
  expect(i.work).toBeNull();
  expect(i.texts.map((x: any) => [x.part, x.from])).toEqual([["base-rules", "base"], ["identity", "identity"], ["identity-rules", "identity"]]);
  expect(i.memory).toMatchObject({ kind: "project", from: "base" });
  expect(i.plugins.map((p: any) => p.name)).toEqual(["tidy", "agentnet"]);
  const b = (await get("/v1/panel/base/setup")).json.has;
  expect(b.texts.map((x: any) => [x.part, x.from])).toEqual([["base-rules", "base"]]);
});

test("a connection of its setup wins over a work-folder program of the same name; a plain program still loses to the work folder (AGENT-1176)", async () => {
  put(join(dir, "agents", "helper", "setup.json"), { identity: "builder", project: work, connections: { notes: "read" } });
  const has = (await get("/v1/panel/standing/helper")).json.has;
  // agent-config.ts offInRepo switches the work folder's "notes" off in the agent's own settings: the connection is used
  expect(has.lost).toContainEqual({ kind: "servers", name: "notes", from: "work", used: "agent", by: "connection" });
  expect(has.lost).toContainEqual({ kind: "servers", name: "house", from: "identity", used: "work" });
  expect(has.counts).toEqual({ skills: 2, connections: 1, programs: 1 });
  const row = (await get("/v1/panel/standing")).json.agents.find((a: any) => a.name === "helper");
  expect(row.counts).toEqual({ skills: 2, connections: 1, programs: 1 });
});

test("a work-folder program its setup switches off is not used and not counted", async () => {
  put(join(dir, "agents", "helper", "setup.json"), { identity: "builder", project: work, settings: { disabledMcpjsonServers: ["notes"] } });
  const has = (await get("/v1/panel/standing/helper")).json.has;
  expect(has.servers.find((s: any) => s.name === "notes").state).toBe("switched off for this agent");
  expect(has.counts.programs).toBe(1);
});

test("the list row counts the real totals", async () => {
  const row = (await get("/v1/panel/standing")).json.agents.find((a: any) => a.name === "helper");
  expect(row.counts).toEqual({ skills: 2, connections: 0, programs: 2 });
});
