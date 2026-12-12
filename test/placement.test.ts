import { afterAll, beforeAll, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LOOP, fetchAsRoot } from "./helpers";

const home = mkdtempSync(join(tmpdir(), "an-pl-"));
process.env.AGENTNET_HOME = home;
const ENV = ["AGENTNET_USAGE_FILE", "USAGE_GUARD_FILE", "USAGE_OVERRIDE_FILE"]; // bun shares one process across test files: undo after
beforeAll(() => {
  process.env.AGENTNET_USAGE_FILE = join(home, "usage.json"); process.env.USAGE_GUARD_FILE = join(home, "none"); process.env.USAGE_OVERRIDE_FILE = join(home, "none2");
  writeFileSync(join(home, "usage.json"), JSON.stringify({ last: { fetchedAt: Date.now() / 1000, windows: [{ key: "five_hour", pct: 10, resetsAt: null, hours: 5 }] } }));
});
afterAll(() => { for (const k of ENV) delete process.env[k]; });
const { buildApp, makeFetch } = await import("../src/server");
{ const { Database } = await import("bun:sqlite"); const { useDatabase } = await import("../src/core/db"); useDatabase(new Database(":memory:")); (await import("../src/net/store"))._reset(); }
const f = await fetchAsRoot(makeFetch(buildApp())); // root.token bearer on every call
const call = (path: string, body?: unknown, method = body ? "POST" : "GET") => f(new Request(`http://x${path}`, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }), LOOP);
const plan = async (b: unknown) => ((await (await call("/v1/admin/plan-spawn", b)).json()) as { plan: any }).plan;
const agents = async () => ((await (await call("/v1/agent/agents?all=1")).json()) as { agents: { name: string }[] }).agents.map((a) => a.name);
const logLines = () => (existsSync(join(home, "logs", "model-routing.jsonl")) ? Bun.file(join(home, "logs", "model-routing.jsonl")).text() : Promise.resolve(""));

test("plan_spawn has no side effects: no agent, no team, no routing log line", async () => {
  const before = (await agents()).length, log = await logLines();
  const p = await plan({ job: "build an api endpoint", project: "/tmp/proj-a", role: "backend" });
  expect(p.name).toBe("backend-1"); expect(p.team).toBeNull(); expect(p.boss).toBe("root");
  expect((await agents()).length).toBe(before); expect(await logLines()).toBe(log);
  expect((await (await call("/v1/agent/teams")).json() as { teams: unknown[] }).teams.length).toBe(0);
  expect(p.model).toBeTruthy(); expect(p.compactWindow).toBe(300000); expect(p.reasons.join("\n")).toContain("a team needs a lead");
});

test("naming picks the next free N", async () => {
  expect((await call("/v1/admin/spawn", { name: "backend-1", job: "x", project: "/tmp/proj-a" })).status).toBe(201);
  expect((await call("/v1/admin/spawn", { name: "backend-2", job: "x", project: "/tmp/other" })).status).toBe(201);
  expect((await plan({ job: "x", role: "backend", project: "/tmp/none" })).name).toBe("backend-3");
});

test("role is inferred from whole job words; the reason names them", async () => {
  const doc = await plan({ job: "fix a typo in agentnet README", project: "/tmp/none" });
  expect(doc.role).toBe("doc"); expect(doc.name).toBe("doc-1"); expect(doc.reasons[0]).toBe('role doc: job words "readme", "typo"');
  expect((await plan({ job: "verify the checkout flow with a screenshot", project: "/tmp/none" })).role).toBe("qa");
  const ui = await plan({ job: "fix the css on the settings page", project: "/tmp/none" });
  expect(ui.role).toBe("web-dev"); expect(ui.reasons[0]).toContain('"css"');
});

test("role inference: whole words only, tie goes to list order, no match = default_role", async () => {
  expect((await plan({ job: "apis and servers", project: "/tmp/none" })).role).toBe("backend"); // no whole-word hit: default
  expect((await plan({ job: "apis and servers", project: "/tmp/none" })).reasons[0]).toContain("the default");
  expect((await plan({ job: "write the docs for the api", project: "/tmp/none" })).role).toBe("doc"); // doc and backend tie at 1: doc is earlier
});

test("role keywords are editable in placement.json", async () => {
  writeFileSync(join(home, "config-placement2.json"), JSON.stringify({ default_role: "lookup", role_keywords: { qa: ["smoke"] } }));
  process.env.AGENTNET_PLACEMENT_FILE = join(home, "config-placement2.json");
  try {
    expect((await plan({ job: "run a smoke run", project: "/tmp/none" })).role).toBe("qa");
    expect((await plan({ job: "screenshot it", project: "/tmp/none" })).role).toBe("lookup"); // qa's list was replaced
  } finally { delete process.env.AGENTNET_PLACEMENT_FILE; }
});

test("a project makes no team: agents on it stay teamless, boss root", async () => {
  const p = await plan({ job: "write tests", role: "qa", project: "/tmp/proj-a" });
  expect(p.team).toBeNull(); expect(p.boss).toBe("root");
  const r = await call("/v1/admin/spawn", { job: "write tests", role: "qa", project: "/tmp/proj-a" });
  expect(r.status).toBe(201);
  const j = await r.json() as { name: string; boss: string; team: string | null };
  expect(j).toMatchObject({ name: "qa-1", boss: "root", team: null });
  expect((await (await call("/v1/agent/teams")).json() as { teams: unknown[] }).teams.length).toBe(0);
});

test("explicit inputs win and the reasons say so", async () => {
  const p = await plan({ job: "x", name: "lookup-7", boss: "root", model: "haiku", soul: "ws/my-soul", project: "/tmp/proj-a" });
  expect(p).toMatchObject({ name: "lookup-7", boss: "root", model: "haiku", soul: "ws/my-soul" }); // auto team has no lead: explicit boss holds
  const r = p.reasons.join("\n");
  expect(r).toContain("name lookup-7: explicit"); expect(r).toContain("boss root: explicit"); expect(r).not.toContain("overrides explicit"); expect(r).toContain("model haiku: explicit"); expect(r).toContain("soul ws/my-soul: explicit");
});

test("a catalog soul is ignored with a warning: the soul catalog is switched off", async () => {
  const p = await plan({ job: "x", name: "lookup-8", soul: "my/soul", project: "/tmp/proj-a" });
  expect(p.soul).toBeUndefined(); expect(p.warnings.join("\n")).toContain("soul my/soul ignored");
});

test("plan_spawn needs a job and is root only", async () => {
  expect((await call("/v1/admin/plan-spawn", { project: "/tmp/x" })).status).toBe(422);
  expect((await call("/v1/admin/plan-spawn?job=fix%20a%20typo&role=lookup")).status).toBe(200);
});

test("a team with a lead is never auto-joined by project", async () => {
  expect((await call("/v1/admin/spawn", { name: "architect-9", job: "lead", project: "/tmp/proj-led" })).status).toBe(201);
  (await import("../src/net/teams")).createTeam({ id: "led-team", name: "led-team", project: "/tmp/proj-led", lead: "architect-9", members: ["architect-9"] } as any);
  const p = await plan({ job: "make a logo", role: "designer", project: "/tmp/proj-led", boss: "root" });
  expect(p.team).toBeNull(); expect(p.boss).toBe("root"); // no auto team, and the led team is not joined by project
});

test("plan_spawn shows the team that fits, and nothing else in the plan changes", async () => {
  const { checkPack, packsDir } = await import("../src/packs/load"), example = join(import.meta.dir, "../examples/packs/web-feature"), at = join(packsDir(), "web-feature");
  const JOB = { job: "Add a settings page to the web app", project: "/tmp/none" }, line = /^team web-feature fits \("page", "web"\): agentnet team run web-feature "<task>"/;
  const bare = await plan(JOB); expect(bare.pack).toBeNull(); expect(bare.reasons.join("\n")).not.toContain("agentnet team run");
  try {
    mkdirSync(packsDir(), { recursive: true }); cpSync(example, at, { recursive: true }); const c = checkPack(at); if (!c.ok) throw new Error("bad example");
    writeFileSync(`${at}.json`, JSON.stringify({ name: "web-feature", version: "1.0.0", source: example, commit: null, digest: c.pack.digest, hooks_ok: false, accepted_at: 1 }));
    const p = await plan(JOB); expect(p.pack).toMatchObject({ pack: "web-feature", flow: "build", why: '"page", "web"' }); expect(p.reasons.filter((r: string) => line.test(r))).toHaveLength(1);
    expect({ ...p, pack: null, reasons: p.reasons.filter((r: string) => !line.test(r)) }).toEqual(bare);
    const none = await plan({ ...JOB, job: "Move the database to a new server" }); expect(none.pack).toBeNull(); expect(none.reasons.join("\n")).not.toContain("agentnet team run");
    const { planSpawn } = await import("../src/net/placement");
    for (const more of [{ brain: "web-feature/builder" }, { lead: true, product: "/tmp/none" }, { copyOf: "x" }]) expect((await planSpawn({ ...JOB, ...more })).pack).toBeNull();
  } finally { rmSync(packsDir(), { recursive: true, force: true }); }
});
