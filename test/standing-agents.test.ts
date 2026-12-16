// Standing agents made from an identity (docs/api.md "Standing agents and identities"): the file, the merge and the owner's routes.
import { beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { LOOP, fetchAsRoot } from "./helpers";
import { keepEnv } from "./env-keep"; keepEnv(); // the agents folder the file sets goes back at its end

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-standing-"));
const { buildApp, makeFetch } = await import("../src/server");
const { readDef } = await import("../src/net/agentEnv");
{ const { Database } = await import("bun:sqlite"); const { useDatabase } = await import("../src/core/db"); useDatabase(new Database(":memory:")); (await import("../src/net/store"))._reset(); }
const f = await fetchAsRoot(makeFetch(buildApp()));
const call = async (method: string, path: string, body?: unknown) => {
  const r = await f(new Request(`http://x${path}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }), LOOP);
  const text = await r.text(); expect(text).not.toContain(SECRET); // no key value in any answer
  return { status: r.status, text, json: (text ? JSON.parse(text) : null) as any };
};

const SECRET = "made-up-value-5521";
const put = (p: string, x: unknown) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, typeof x === "string" ? x : JSON.stringify(x, null, 2) + "\n"); return p; };
let dir = "", envFile = "";
const agentFile = (name: string) => join(dir, "agents", name, "setup.json");
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "an-standing-agents-")); process.env.AGENTNET_AGENTS_DIR = dir; process.env.AGENTNET_BRAINS_DIR = join(dir, "brains");
  process.env.AGENTNET_HOMES = join(mkdtempSync(join(tmpdir(), "an-standing-homes-")), "homes");
  put(join(dir, "base", "setup.json"), { permissions: { deny: ["Bash(sudo rm:*)"] }, settings: { skipAutoPermissionPrompt: true } }); put(join(dir, "base", "rules.md"), "core rules");
  put(join(dir, "library", "skills", "tdd", "SKILL.md"), "---\nname: tdd\ndescription: Test first\n---\nx");
  put(join(dir, "library", "skills", "brand", "SKILL.md"), "---\nname: brand\ndescription: The brand voice\n---\nx");
  put(join(dir, "library", "skills", "pony", "SKILL.md"), "---\nname: pony\ndescription: >\n  Pony tails for\n  long hair.\n---\nx");
  put(join(dir, "library", "servers.json"), { house: { command: "h", keys: ["HOUSE_KEY"], label: "The house tools", about: "Rules and notes of the house" }, shop: { command: "s" } });
  put(join(dir, "types", "builder", "setup.json"), { description: "builds things", skills: ["tdd"], servers: ["house"], permissions: { allow: ["Bash(ls:*)"] } });
  put(join(dir, "types", "builder", "rules.md"), "builder rules");
  put(join(dir, "brains", "builder.md"), "---\nname: builder\ndescription: A builder\nversion: 2\n---\nYou build small things.\n");
  envFile = put(join(dir, "keys.env"), `HOUSE_KEY=${SECRET}\n`);
});
const make = (extra: Record<string, unknown> = {}) => call("POST", "/v1/panel/standing", { name: "helper", identity: "builder", description: "helps", env_file: envFile, ...extra });

test("the merge: base, then identity, then agent; lists add up, off takes away, the agent's permissions win key by key", () => {
  put(agentFile("helper"), { identity: "builder", skills: ["brand"], servers: ["shop"], off: { servers: ["house"] }, permissions: { allow: ["Bash(pwd)"] }, connections: {} });
  const d = readDef(agentFile("helper"));
  expect(d.skills).toEqual(["tdd", "brand"]); expect(d.servers).toEqual(["shop"]);
  expect(d.permissions).toEqual({ allow: ["Bash(pwd)"] });
  expect(d.identity).toBe("builder");
});

test("a deny of the identity holds for its agents: deny lists add up, without doubles; allow stays the agent's own", async () => {
  put(join(dir, "types", "builder", "setup.json"), { description: "builds things", skills: ["tdd"], servers: ["house"], permissions: { allow: ["Bash(ls:*)"], deny: ["Bash(curl:*)", "Bash(git push:*)"] } });
  put(agentFile("helper"), { identity: "builder", permissions: { allow: ["Bash(pwd)"], deny: ["Bash(git push:*)", "Bash(wget:*)"] } });
  const d = readDef(agentFile("helper"));
  expect(d.permissions).toEqual({ allow: ["Bash(pwd)"], deny: ["Bash(curl:*)", "Bash(git push:*)", "Bash(wget:*)"] });
  const e = (await call("GET", "/v1/panel/standing/helper")).json.effective.permissions;
  expect(e.deny).toEqual([{ rule: "Bash(sudo rm:*)", from: "base" }, { rule: "Bash(curl:*)", from: "identity" }, { rule: "Bash(git push:*)", from: "identity" }, { rule: "Bash(wget:*)", from: "agent" }]);
  expect(e.allow).toEqual([{ rule: "Bash(pwd)", from: "agent" }]);
  // a deny the identity gets later holds too
  put(join(dir, "types", "builder", "setup.json"), { description: "builds things", permissions: { deny: ["Bash(curl:*)", "Bash(git push:*)", "Bash(scp:*)"] } });
  expect(readDef(agentFile("helper")).permissions.deny).toContain("Bash(scp:*)");
});

test("an agent file whose identity does not exist cannot start", () => {
  put(agentFile("helper"), { identity: "nobody" });
  expect(() => readDef(agentFile("helper"))).toThrow("identity nobody");
});

test("make, list and read one: what it gets with the source of each, key names only", async () => {
  const made = await make({ skills: ["brand"] });
  expect(made.status).toBe(201);
  expect(existsSync(agentFile("helper"))).toBe(true);
  const e = made.json.effective;
  expect(e.skills).toEqual([{ name: "tdd", about: "Test first", from: "identity" }, { name: "brand", about: "The brand voice", from: "agent" }]);
  expect(e.servers).toEqual([{ name: "house", label: "The house tools", about: "Rules and notes of the house", from: "identity" }]);
  expect(e.keys).toEqual([{ name: "HOUSE_KEY", from: "identity", set: true }]);
  expect(e.permissions.deny).toContainEqual({ rule: "Bash(sudo rm:*)", from: "base" });
  expect(made.json.text.identity).toContain("You build small things.");
  const list = await call("GET", "/v1/panel/standing");
  expect(list.json.agents).toEqual([expect.objectContaining({ name: "helper", identity: "builder", description: "helps", state: "stopped", live: false, counts: { skills: 2, connections: 0, programs: 1 }, changed: false })]);
  expect((await call("GET", "/v1/panel/standing/helper")).json.version).toBe(made.json.version);
  expect((await make()).status).toBe(409);
  expect((await call("POST", "/v1/panel/standing", { name: "other", identity: "nobody" })).status).toBe(422);
});

test("off takes away what the identity gives", async () => {
  await make({ off: { servers: ["house"], skills: ["tdd"] } });
  const g = (await call("GET", "/v1/panel/standing/helper")).json;
  expect(g.effective.servers).toEqual([]); expect(g.effective.skills).toEqual([]); expect(g.effective.keys).toEqual([]);
});

test("a deny of the base is never taken away", async () => {
  const made = await make();
  const p = await call("PATCH", "/v1/panel/standing/helper", { version: made.json.version, set: { permissions: { deny: [] } } });
  expect(p.status).toBe(200); expect(p.json.counts_at).toBe("next start");
  expect(p.json.effective.permissions.deny).toContainEqual({ rule: "Bash(sudo rm:*)", from: "base" });
  expect((await call("PATCH", "/v1/panel/standing/helper", { version: p.json.version, set: { off: { permissions: ["Bash(sudo rm:*)"] } } })).status).toBe(422);
});

test("a change that would not start is refused before it is written", async () => {
  const made = await make(), before = readFileSync(agentFile("helper"), "utf8");
  const bad = await call("PATCH", "/v1/panel/standing/helper", { version: made.json.version, set: { skills: ["nope"] } });
  expect(bad.status).toBe(422); expect(bad.json.detail).toContain("skill nope"); expect(bad.json.field).toBe("skills");
  const who = await call("PATCH", "/v1/panel/standing/helper", { version: made.json.version, set: { identity: "nobody" } });
  expect(who.status).toBe(422); expect(who.json.field).toBe("identity");
  const cw = await call("PATCH", "/v1/panel/standing/helper", { version: made.json.version, set: { context_window: -3 } });
  expect(cw.status).toBe(422); expect(cw.json.field).toBe("context_window");
  expect(readFileSync(agentFile("helper"), "utf8")).toBe(before);
});

test("a file that changed meanwhile is not overwritten: 409", async () => {
  const made = await make();
  put(agentFile("helper"), { ...JSON.parse(readFileSync(agentFile("helper"), "utf8")), description: "by hand" });
  const p = await call("PATCH", "/v1/panel/standing/helper", { version: made.json.version, set: { description: "page" } });
  expect(p.status).toBe(409); expect(JSON.parse(readFileSync(agentFile("helper"), "utf8")).description).toBe("by hand");
  const t = await call("PATCH", "/v1/panel/standing/helper", { version: made.json.version, text: { rules: "more" } });
  expect(t.status).toBe(409); expect(existsSync(join(dir, "agents", "helper", "rules.md"))).toBe(false);
});

test("only the changed field changes in the file; texts are written and removed", async () => {
  const hand = '{ "identity": "builder",\n    "description": "helps",   "env_file": ' + JSON.stringify(envFile) + " }\n";
  put(agentFile("helper"), hand);
  const g = (await call("GET", "/v1/panel/standing/helper")).json;
  const p = await call("PATCH", "/v1/panel/standing/helper", { version: g.version, set: { description: "helps more" }, text: { rules: "say hi", own: "my own text" } });
  expect(p.status).toBe(200);
  expect(readFileSync(agentFile("helper"), "utf8")).toBe(hand.replace('"helps"', '"helps more"'));
  expect(p.json.text).toEqual({ identity: expect.stringContaining("You build small things."), own: "my own text", rules: "say hi" });
  const q = await call("PATCH", "/v1/panel/standing/helper", { version: p.json.version, set: { label: null }, text: { own: null } });
  expect(q.status).toBe(200); expect(existsSync(join(dir, "agents", "helper", "identity.md"))).toBe(false);
});

test("an identity: read and change its setup; an unknown one is 404", async () => {
  await make();
  const g = await call("GET", "/v1/panel/identities/builder/setup");
  expect(g.status).toBe(200); expect(g.json.agents).toEqual(["helper"]); expect(g.json.text.rules).toBe("builder rules");
  expect(g.json.effective.skills).toEqual([{ name: "tdd", about: "Test first", from: "identity" }]);
  const p = await call("PATCH", "/v1/panel/identities/builder/setup", { version: g.json.version, set: { skills: ["tdd", "brand"] } });
  expect(p.status).toBe(200); expect(JSON.parse(readFileSync(join(dir, "types", "builder", "setup.json"), "utf8")).skills).toEqual(["tdd", "brand"]);
  expect((await call("PATCH", "/v1/panel/identities/builder/setup", { version: p.json.version, set: { skills: ["nope"] } })).status).toBe(422);
  expect((await call("PATCH", "/v1/panel/identities/builder/setup", { version: g.json.version, set: { skills: [] } })).status).toBe(409);
  expect((await call("GET", "/v1/panel/identities/nobody/setup")).status).toBe(404);
});

// The brains folder as a git repository with a changelog in the head lines (the form of the real brains folder).
const git = (cwd: string, ...a: string[]) => { const r = Bun.spawnSync(["git", "-C", cwd, ...a]); return r.stdout.toString().replace(/\n+$/, ""); };
const brainsRepo = () => {
  const b = join(dir, "brains");
  put(join(b, "builder.md"), "---\nname: builder\ndescription: A builder\nversion: 2\nchangelog:\n  - {v: 1, date: 2026-11-01, msg: null, change: \"first version\"}\n  - {v: 2, date: 2026-11-02, msg: null, change: \"second\"}\nskills: []\n---\nYou build small things.\n");
  put(join(b, "other.md"), "---\nname: other\n---\nother text\n");
  git(b, "init", "-q"); git(b, "config", "user.email", "t@example.invalid"); git(b, "config", "user.name", "t"); git(b, "config", "commit.gpgsign", "false");
  git(b, "add", "-A"); git(b, "commit", "-q", "-m", "start");
  return b;
};
const editText = async (body: string) => {
  const g = await call("GET", "/v1/panel/identities/builder/setup");
  return call("PATCH", "/v1/panel/identities/builder/setup", { version: g.json.version, text: { identity: body } });
};

test("a change of an identity's text is a new version: version + 1, one changelog line, a commit of only that file", async () => {
  const b = brainsRepo();
  put(join(b, "other.md"), "---\nname: other\n---\nother text, not saved\n"); // the owner's own uncommitted work
  put(join(b, "staged.md"), "staged\n"); git(b, "add", "staged.md");
  const p = await editText("You build small, correct things.\n");
  expect(p.status).toBe(200); expect(p.json.committed).toBe(true);
  const t = readFileSync(join(b, "builder.md"), "utf8");
  expect(t).toContain("version: 3\n");
  expect(t).toMatch(/  - \{v: 2, date: 2026-11-02, msg: null, change: "second"\}\n  - \{v: 3, date: \d{4}-\d\d-\d\d, msg: null, change: "edited on the Agents page"\}\nskills: \[\]\n---\nYou build small, correct things.\n$/);
  expect(git(b, "log", "-1", "--name-only", "--format=")).toBe("builder.md");
  expect(git(b, "status", "--porcelain")).toBe(" M other.md\nA  staged.md");
  // the same text again: no new version, no commit
  const n = git(b, "rev-list", "--count", "HEAD"), again = await editText("You build small, correct things.\n");
  expect(again.status).toBe(200); expect(readFileSync(join(b, "builder.md"), "utf8")).toBe(t); expect(git(b, "rev-list", "--count", "HEAD")).toBe(n);
});

test("a text change without git or without a changelog: version + 1, no changelog line, committed false", async () => {
  const p = await editText("You build other things.\n");
  expect(p.status).toBe(200); expect(p.json.committed).toBe(false);
  expect(readFileSync(join(dir, "brains", "builder.md"), "utf8")).toBe("---\nname: builder\ndescription: A builder\nversion: 3\n---\nYou build other things.\n");
});

test("a commit that fails keeps the write and answers committed false", async () => {
  const b = brainsRepo();
  put(join(b, ".git", "hooks", "pre-commit"), "#!/bin/sh\nexit 1\n"); Bun.spawnSync(["chmod", "+x", join(b, ".git", "hooks", "pre-commit")]);
  const p = await editText("You build broken things.\n");
  expect(p.status).toBe(200); expect(p.json.committed).toBe(false);
  expect(readFileSync(join(b, "builder.md"), "utf8")).toContain("version: 3\n");
  expect(git(b, "status", "--porcelain")).toBe(" M builder.md");
});

test("remove: the folder moves to agents/.removed, nothing is deleted", async () => {
  await make();
  const d = await call("DELETE", "/v1/panel/standing/helper");
  expect(d.status).toBe(200); expect(existsSync(join(dir, "agents", "helper"))).toBe(false);
  const [moved] = readdirSync(join(dir, "agents", ".removed")); expect(moved).toStartWith("helper-");
  expect(existsSync(join(dir, "agents", ".removed", moved!, "setup.json"))).toBe(true);
  expect((await call("GET", "/v1/panel/standing")).json.agents).toEqual([]);
  expect((await call("DELETE", "/v1/panel/standing/helper")).status).toBe(404);
});

test("a program and a service say their label and their line apart, for the setup and for the library", async () => {
  put(join(dir, "library", "servers.json"), { house: { command: "h", label: "The house tools", about: "Rules and notes of the house" }, draw: { type: "http", url: "https://draw.example/mcp", label: "Draw", about: "Draws pictures", auth: "none" } });
  const { addConnection, removeConnection } = await import("../src/net/connections/store");
  addConnection({ name: "draw-1", service: "draw", rights: "read" });
  try {
    put(agentFile("helper"), { identity: "builder", connections: { "draw-1": "read" } });
    const e = (await call("GET", "/v1/panel/standing/helper")).json.effective;
    expect(e.servers).toEqual([{ name: "house", label: "The house tools", about: "Rules and notes of the house", from: "identity" }]);
    expect(e.connections).toEqual([{ name: "draw-1", label: "Draw", about: "Draws pictures", grant: "read", from: "agent" }]);
    expect((await call("GET", "/v1/panel/library")).json.setup.connections).toContainEqual({ name: "draw-1", label: "Draw", about: "Draws pictures" });
  } finally { removeConnection("draw-1"); }
});

test("the library says what a setup can add", async () => {
  const l = (await call("GET", "/v1/panel/library")).json.setup;
  expect(l.skills).toEqual([{ name: "brand", about: "The brand voice" }, { name: "pony", about: "Pony tails for long hair." }, { name: "tdd", about: "Test first" }]); // a folded description too
  expect(l.servers).toEqual([{ name: "house", label: "The house tools", about: "Rules and notes of the house" }, { name: "shop", label: "shop", about: "s" }]);
  expect(l.permissions).toEqual([{ rule: "deny Bash(sudo rm:*)", about: "the base: every agent" }]);
});

test("the standing switch on the same path keeps working", async () => {
  expect((await call("POST", "/v1/panel/standing", { agent: "nobody", on: true })).status).toBe(404);
});

test("the base: read it in the same form; change its skills, rules and settings; a deny or a hook stays a change in the file", async () => {
  await make();
  const g = await call("GET", "/v1/panel/base/setup");
  expect(g.status).toBe(200); expect(g.json.agents).toEqual(["helper"]); expect(g.json.identities).toContain("builder"); expect(g.json.text.rules).toBe("core rules");
  expect(g.json.effective.permissions.deny).toEqual([{ rule: "Bash(sudo rm:*)", from: "base" }]);
  const noDeny = await call("PATCH", "/v1/panel/base/setup", { version: g.json.version, set: { permissions: { allow: ["Bash(pwd)"] } } });
  expect(noDeny.status).toBe(422); expect(noDeny.json.detail).toContain(join(dir, "base", "setup.json")); expect(noDeny.json.field).toBe("permissions");
  const hooks = await call("PATCH", "/v1/panel/base/setup", { version: g.json.version, set: { hooks: {} } });
  expect(hooks.status).toBe(422); expect(hooks.json.detail).toContain(join(dir, "base", "setup.json"));
  const nope = await call("PATCH", "/v1/panel/base/setup", { version: g.json.version, set: { skills: ["nope"] } });
  expect(nope.status).toBe(422); expect(nope.json.detail).toContain("helper would not start: skill nope"); expect(nope.json.detail).toContain("builder would not start"); expect(nope.json.field).toBe("skills");
  const ok = await call("PATCH", "/v1/panel/base/setup", { version: g.json.version, set: { skills: ["brand"], permissions: { allow: ["Bash(pwd)"], deny: ["Bash(sudo rm:*)"] } }, text: { rules: "core rules, more" } });
  expect(ok.status).toBe(200); expect(ok.json.counts_at).toBe("next start"); expect(ok.json.text.rules).toBe("core rules, more");
  expect((await call("GET", "/v1/panel/standing/helper")).json.effective.skills).toContainEqual({ name: "brand", about: "The brand voice", from: "base" });
  expect((await call("PATCH", "/v1/panel/base/setup", { version: g.json.version, set: { skills: [] } })).status).toBe(409);
});

test("the list shows the standing agents without a file too, with the setup they run on; they cannot be changed here", async () => {
  await make();
  const { db } = await import("../src/core/db"), ins = (id: string, name: string, standing: number, envDef: string | null) =>
    db().run("INSERT INTO agents (id, name, gen, spawned_at, standing, env_def) VALUES (?, ?, 1, 1, ?, ?)", [id, name, standing, envDef]);
  ins("chat#1", "chat", 1, null); ins("typed#1", "typed", 1, JSON.stringify({ def: join(dir, "types", "builder", "setup.json") })); ins("worker#1", "worker", 0, null);
  try {
    const l = (await call("GET", "/v1/panel/standing")).json.agents as any[];
    expect(l.map((a) => [a.name, a.setup, a.editable])).toEqual([["helper", "file", true], ["chat", "shared", false], ["typed", "type", false]]);
    expect(l[1].note).toContain("shared setup"); expect(l[2].note).toContain("agentnet agents adopt typed");
    expect(l.map((a) => [a.name, a.counts])).toEqual([["helper", { skills: 1, connections: 0, programs: 1 }], ["chat", { skills: 0, connections: 0, programs: 0 }], ["typed", { skills: 1, connections: 0, programs: 1 }]]); // a type's setup counts too
    expect((await call("GET", "/v1/panel/standing/chat")).status).toBe(404);
  } finally { db().run("DELETE FROM agents WHERE id IN ('chat#1', 'typed#1', 'worker#1')"); }
});

test("adopt as an owner route: GET is the dry run in plain lines, POST does it and answers the new row", async () => {
  const { db } = await import("../src/core/db");
  put(join(dir, "types", "typed", "setup.json"), { description: "a bot", servers: ["house"] });
  const envDef = JSON.stringify({ def: join(dir, "types", "typed", "setup.json"), env_file: envFile });
  db().run("INSERT INTO agents (id, name, gen, spawned_at, standing, env_def, model, boss) VALUES ('typed#1', 'typed', 1, 1, 1, ?, 'sonnet', 'root')", [envDef]);
  db().run("INSERT INTO agents (id, name, gen, spawned_at, standing, env_def) VALUES ('chat#1', 'chat', 1, 1, 1, NULL)");
  try {
    const g = await call("GET", "/v1/panel/standing/typed/adopt");
    expect(g.status).toBe(200);
    expect(g.json).toMatchObject({ name: "typed", identity: "typed", ok: true });
    expect(g.json.reason).toBeUndefined();
    expect(g.json.makes).toEqual([
      "identity typed: its own folder types/typed, as it is",
      "agents/typed/setup.json: its own part (description, model, boss, env file)",
      "its next start reads agents/typed/setup.json; types/typed/setup.json stays",
    ]);
    expect(g.json.differs).toEqual([{ what: "rules and text", before: "base/rules.md", after: "base/rules.md, no identity text" }]);
    expect(existsSync(join(dir, "agents", "typed"))).toBe(false); // the dry run writes nothing
    expect((await call("GET", "/v1/panel/standing/typed/adopt?identity=builder")).json).toMatchObject({ identity: "builder", ok: true });
    const shared = await call("GET", "/v1/panel/standing/chat/adopt");
    expect(shared.status).toBe(200); expect(shared.json).toMatchObject({ name: "chat", ok: false, makes: [], differs: [] }); expect(shared.json.reason).toContain("runs on the shared setup");
    expect((await call("GET", "/v1/panel/standing/nobody/adopt")).status).toBe(404);

    const p = await call("POST", "/v1/panel/standing/typed/adopt", {});
    expect(p.status).toBe(200);
    expect(p.json).toMatchObject({ name: "typed", identity: "typed", setup: "file", editable: true, model: "sonnet", boss: "root" });
    expect(JSON.parse((db().query("SELECT env_def FROM agents WHERE id = 'typed#1'").get() as { env_def: string }).env_def).def).toBe(agentFile("typed"));
    expect(JSON.parse(readFileSync(agentFile("typed"), "utf8"))).toEqual({ identity: "typed", description: "a bot", model: "sonnet", boss: "root", env_file: envFile });
    const again = await call("POST", "/v1/panel/standing/typed/adopt", {});
    expect(again.status).toBe(422); expect(again.json.detail).toContain("has a file already");
    expect((await call("POST", "/v1/panel/standing/chat/adopt", {})).status).toBe(422);
  } finally { db().run("DELETE FROM agents WHERE id IN ('typed#1', 'chat#1')"); }
});

test("a stopped or asleep agent says so and is not live; a running one is", async () => {
  const { db } = await import("../src/core/db"), { createAgent } = await import("../src/net/routes"), { emit, flush } = await import("../src/net/store");
  await make();
  const mk = (name: string) => { const a = createAgent({ name, job: "t", by: "t" }); db().run("UPDATE agents SET standing = 1, env_def = ? WHERE id = ?", [JSON.stringify({ def: join(dir, "types", "builder", "setup.json") }), a.id]); emit({ agent: a.id, type: "AgentConnected", data: { pid: process.pid, session: `s-${name}` }, source: "mod" }); return a.id; };
  const ids = { runs: mk("runs"), sleeps: mk("sleeps"), stopped: mk("stopped") };
  emit({ agent: ids.sleeps, type: "AgentSlept", data: {}, source: "service" });
  db().run("UPDATE agents SET desired = 'stopped' WHERE id = ?", [ids.stopped]); emit({ agent: ids.stopped, type: "DesiredChanged", data: { desired: "stopped" }, source: "service" }); emit({ agent: ids.stopped, type: "AgentSlept", data: {}, source: "service" });
  flush();
  try {
    const l = (await call("GET", "/v1/panel/standing")).json.agents as any[], at = (n: string) => l.find((a) => a.name === n);
    expect([at("runs").state, at("runs").live]).toEqual(["idle", true]);
    expect([at("sleeps").state, at("sleeps").live]).toEqual(["asleep", false]);
    expect([at("stopped").state, at("stopped").live]).toEqual(["stopped", false]);
  } finally { db().run("DELETE FROM agents WHERE id IN (?, ?, ?)", Object.values(ids)); }
});
