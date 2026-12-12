import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Default brains come from two layers: the user's own folder over the shipped core (config/brains). The higher layer wins by name. Location lists: brains-locations.test.ts.
const root = realpathSync(mkdtempSync(join(tmpdir(), "an-layers-")));
const dirs = { locations: join(root, "loc"), user: join(root, "user"), shipped: join(root, "shipped") };
const put = (dir: string, name: string, body: string, v = 1) => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, `${name}.md`), `---\nname: ${name}\ndescription: "${name} in ${dir.split("/").pop()}"\nversion: ${v}\n---\n${body}\n`); };
const index = (dir: string, j: unknown) => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, "index.json"), JSON.stringify(j)); };
const lib = async () => await import("../src/net/brains");

const KEYS = ["AGENTNET_AGENTS_DIR", "AGENTNET_LOCATIONS_DIR", "AGENTNET_BRAINS_DIR", "AGENTNET_SHIPPED_BRAINS_DIR"];
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
afterAll(() => { for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });
beforeEach(() => {
  process.env.AGENTNET_LOCATIONS_DIR = dirs.locations; process.env.AGENTNET_BRAINS_DIR = dirs.user; process.env.AGENTNET_SHIPPED_BRAINS_DIR = dirs.shipped;
});
afterEach(() => { for (const d of Object.values(dirs)) { try { require("node:fs").rmSync(d, { recursive: true, force: true }); } catch { /* none */ } } });

test("shipped defaults serve a user who has no brains folder", async () => {
  put(dirs.shipped, "generalist", "SHIPPED G"); put(dirs.shipped, "backend", "SHIPPED B");
  index(dirs.shipped, { default: "generalist", roles: { backend: "backend" } });
  const { pickBrain, listBrains } = await lib();
  expect(pickBrain("backend")?.text).toContain("SHIPPED B");
  expect(pickBrain("unknown")?.id).toBe("generalist@v1");
  expect(listBrains().brains.map((b) => [b.name, b.source])).toEqual([["backend", "shipped"], ["generalist", "shipped"]]);
});

test("same name: user beats shipped, and the list shows the source and what it hides", async () => {
  for (const d of [dirs.user, dirs.shipped]) put(d, "same", `FROM ${d.split("/").pop()}`);
  put(dirs.user, "mine", "U"); put(dirs.shipped, "base", "S");
  const { loadBrain, listBrains } = await lib();
  expect(loadBrain("same").text).toContain("FROM user");
  const rows = Object.fromEntries(listBrains().brains.map((b) => [b.name, b]));
  expect(rows.same!.source).toBe("user"); expect(rows.same!.shadows).toEqual(["shipped"]);
  expect([rows.mine!.source, rows.base!.source]).toEqual(["user", "shipped"]);
});

test("a type's folder comes first: its brain.md, with the skills of the setup.json beside it; a folder without a brain changes nothing", async () => {
  const agents = join(dirs.user, "agents"), type = (n: string, setup: unknown, body?: string) => { const d = join(agents, "types", n); mkdirSync(d, { recursive: true }); writeFileSync(join(d, "setup.json"), JSON.stringify(setup)); if (body) writeFileSync(join(d, "brain.md"), `---\nversion: 2\n---\n${body}\n`); };
  process.env.AGENTNET_AGENTS_DIR = agents; put(dirs.user, "moved", "OLD"); put(dirs.user, "stays", "STAYS"); put(dirs.shipped, "moved", "SHIPPED"); type("moved", { skills: ["tdd", "brand"] }, "NEW"); type("stays", {}); type("bot", {});
  const { loadBrain, listBrains, userBrains } = await lib(), b = loadBrain("moved");
  expect(b.id).toBe("moved@v2"); expect(b.text).toContain("NEW"); expect(b.text).toContain("Load these skills with the Skill tool before the work they cover: tdd, brand."); expect(loadBrain("stays").text).toContain("STAYS");
  expect(listBrains().brains.map((x) => [x.name, x.source, x.shadows, x.skills])).toEqual([["moved", "user", ["shipped"], ["tdd", "brand"]], ["stays", "user", [], []]]);
  expect(userBrains()).toEqual([{ name: "moved", file: join(agents, "types", "moved", "brain.md") }, { name: "stays", file: join(dirs.user, "stays.md") }]); expect(userBrains(dirs.user)[0]!.file).toBe(join(dirs.user, "moved.md"));
});

test("user wins over shipped", async () => {
  put(dirs.user, "same", "USER"); put(dirs.shipped, "same", "SHIPPED");
  const { loadBrain } = await lib();
  expect(loadBrain("same").text).toContain("USER");
});

test("a type that has the role's own name is that role's brain, whatever the index says for one of its words", async () => {
  const { pickBrain } = await lib(), agents = join(root, "agents-own"); process.env.AGENTNET_AGENTS_DIR = agents;
  put(dirs.user, "checker", "CHECKER"); writeFileSync(join(dirs.user, "index.json"), JSON.stringify({ roles: { reviewer: "checker" }, default: "checker" }));
  expect(pickBrain("pr-reviewer")?.name).toBe("checker"); // no such type: the index decides, as today
  mkdirSync(join(agents, "types", "pr-reviewer"), { recursive: true }); writeFileSync(join(agents, "types", "pr-reviewer", "brain.md"), "---\nname: pr-reviewer\nversion: 1\n---\nOWN\n"); writeFileSync(join(agents, "types", "pr-reviewer", "setup.json"), "{}");
  expect(pickBrain("pr-reviewer")).toMatchObject({ name: "pr-reviewer", text: expect.stringContaining("OWN") }); expect(pickBrain("ui-reviewer")?.name).toBe("checker");
});

test("index roles merge per key: the user's role and default win, shipped roles fill the rest", async () => {
  put(dirs.shipped, "generalist", "SG"); put(dirs.shipped, "backend", "SB"); put(dirs.shipped, "writer", "SW");
  put(dirs.user, "mine", "UM"); put(dirs.user, "generalist", "UG");
  index(dirs.shipped, { default: "generalist", roles: { backend: "backend", writer: "writer" } });
  index(dirs.user, { default: "mine", roles: { backend: "mine" } });
  const { pickBrain, isDefaultBrain } = await lib();
  expect(pickBrain("backend")?.name).toBe("mine");
  expect(pickBrain("writer")?.name).toBe("writer");
  expect(pickBrain("nothing")?.name).toBe("mine");
  expect(isDefaultBrain("mine")).toBe(true); expect(isDefaultBrain("generalist")).toBe(false);
});

test("the shipped set: the short core list, each loads, every role maps to a file, every member type still gets a brain, no private text", async () => {
  delete process.env.AGENTNET_SHIPPED_BRAINS_DIR; process.env.AGENTNET_BRAINS_DIR = join(root, "none");
  const shipped = join(import.meta.dir, "..", "config", "brains");
  const { loadBrain, pickBrain } = await lib();
  const types = Object.keys(JSON.parse(readFileSync(join(import.meta.dir, "..", "config", "hierarchy.example.json"), "utf8")).member_types);
  expect(types.length).toBeGreaterThan(5);
  expect(readdirSync(shipped).filter((f) => f.endsWith(".md")).sort()).toEqual(["backend.md", "designer.md", "devops.md", "generalist.md", "researcher.md", "verifier.md", "web-dev.md"]);
  for (const t of types) expect([t, pickBrain(t) !== null]).toEqual([t, true]);
  for (const n of ["backend", "designer", "devops", "generalist", "researcher", "verifier", "web-dev"]) expect(loadBrain(n).id).toBe(`${n}@v1`);
  const idx = JSON.parse(readFileSync(join(shipped, "index.json"), "utf8"));
  for (const n of [idx.default, ...Object.values(idx.roles) as string[]]) expect([n, existsSync(join(shipped, `${n}.md`))]).toEqual([n, true]);
  const bad = /umur|yavuz|\.home\b|\/Users\/|~\/\.claude|~\/\.agents|telegram|house mcp|plane\.home|obsidian/i;
  for (const f of readdirSync(shipped)) expect([f, bad.exec(readFileSync(join(shipped, f), "utf8"))?.[0] ?? null]).toEqual([f, null]);
});

test("routes: scan lists proposals of a connected repo, accept writes a brain into that repo's location list, and the panel groups it there", async () => {
  const { LOOP, fetchAsRoot } = await import("./helpers"); const { buildApp, makeFetch } = await import("../src/server");
  const { connectRepo } = await import("../src/net/repos");
  const repo = join(root, "myrepo"); mkdirSync(join(repo, ".claude/agents"), { recursive: true }); writeFileSync(join(repo, ".claude/agents/helper.md"), "---\ndescription: Helps\n---\nHELP BODY\n");
  for (const a of [["init", "-q"], ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "i"]]) Bun.spawnSync(["git", "-C", repo, ...a]);
  expect(connectRepo(repo).ok).toBe(true);
  put(dirs.user, "helper", "USER HELPER");
  const f = await fetchAsRoot(makeFetch(buildApp()));
  const call = (path: string, body?: unknown) => f(new Request(`http://x${path}`, { method: body ? "POST" : "GET", headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }), LOOP);
  const scan = await (await call("/api/v1/brains/scan")).json() as { proposals: { id: string; name: string; exists: boolean }[] };
  expect(scan.proposals.map((p) => [p.name, p.exists])).toEqual([["helper", false]]);
  expect(existsSync(join(dirs.locations))).toBe(false); // a scan writes nothing
  const acc = await (await call("/api/v1/brains/accept", { ids: [scan.proposals[0]!.id] })).json() as { written: string[] };
  expect(acc.written).toEqual(["helper"]);
  const list = await (await call("/api/v1/brains")).json() as { brains: { name: string; source: string; shadows: string[] }[] };
  expect(list.brains.find((b) => b.name === "helper")).toMatchObject({ source: "user" }); // the user's own brain stays in the default list
  const loc = (list as unknown as { locations: { path: string; brains: { name: string; source: string }[] }[] }).locations;
  expect(loc.map((l) => [l.path, l.brains.map((b) => [b.name, b.source])])).toEqual([[repo, [["helper", "location"]]]]);
  expect((await call("/api/v1/brains/location", { path: repo, name: "extra", description: "Extra", text: "EXTRA" })).status).toBe(201);
  expect((await call("/api/v1/brains/location", { path: repo, name: "extra", text: "again" })).status).toBe(409);
  expect((await call("/api/v1/brains/location/remove", { path: repo, name: "extra" })).status).toBe(200);
  expect((await call("/api/v1/brains/location/remove", { path: repo, name: "extra" })).status).toBe(404);
  expect((await call("/api/v1/brains/accept", { ids: "x" })).status).toBe(400);
});
