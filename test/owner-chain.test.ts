// The owner-ask chain (docs/plans/intent-chain-spec-2026-12-06.md, mechanism 1, slim part): owner messages keep their files, a
// goal is a chain of messages (ask, detail, approval, correction), jobs link by explicit link only (cited or inherited), and
// GET /context gives an agent its job's goal chain, files, items, past jobs and design pictures. No gates.
import { beforeAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-chain-"));
process.env.AGENTNET_OWNER_ASKS = "1";
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { db, useDatabase } = await import("../src/core/db");
const { dir } = await import("../src/core/config");
const { tracing } = await import("../src/core/http");
type Env = import("../src/core/http").Env;
const st = await import("../src/net/store");
const rt = await import("../src/net/routes");
const sc = await import("../src/net/scores");
const oa = await import("../src/net/ownerAsks");

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
const tok: Record<string, string> = {};
const call = (who: string, method: string, path: string) =>
  app.request(`/api/v1/agentnet${path}`, { method, headers: { authorization: `Bearer ${tok[who] ?? who}`, "content-type": "application/json" } });

let reply: (system: string, input: string) => string = () => '{"kind":"goal","list":[],"about":null}';
oa.ownerDeps.model = async (system, input) => ({ text: reply(system, input), tokens: 10 });
oa.ownerDeps.notify = () => {};
const T0 = Date.parse("2026-11-18T10:00:00Z");
const cfg = { daily_token_cap: 250_000 };
const msg = (id: string, text: string, ts = T0, files?: import("../src/net/ownerAsks").OwnerFile[]) => ({ source: "tg", msgId: id, ts, text, ...(files ? { files } : {}) });
const chain = (g: number) => db().query("SELECT msg_id, role FROM owner_goal_msgs WHERE goal_id = ? ORDER BY at, msg_id").all(g) as { msg_id: string; role: string }[];

let n = 0;
async function agent(steps: string[], brief?: string, by = "root") {
  const name = `ch-${++n}`, made = rt.createAgent({ name, boss: by, job: "t", goal: "g", by: "test" }, T0 - 60_000);
  tok[name] = made.token;
  await call(name, "POST", "/hello");
  let briefPath: string | null = null;
  if (brief != null) { briefPath = join(process.env.AGENTNET_HOME!, `brief-${name}.md`); writeFileSync(briefPath, brief); }
  const r = rt.startJob(made.id, { by, goal: "fixture job", brief: briefPath, steps }, T0);
  return { name, id: made.id, warnings: r.warnings };
}
const closeJob = (id: string, ts: number) => { st.emit({ agent: id, type: "JobClosed", data: { outcome: "done", reason: "done", msg_id: null }, source: "service", ts }); st.flush(); };

beforeAll(() => {
  useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:"));
  tok.root = rt.createAgent({ name: "root", job: "t", by: "test", standing: true, director: true }).token;
});
beforeEach(() => {
  oa.ensureSchema();
  for (const t of ["owner_msgs", "owner_goals", "owner_links", "owner_items", "owner_goal_msgs"]) db().run(`DELETE FROM ${t}`);
  reply = () => '{"kind":"goal","list":[],"about":null}';
});

test("chain: a telegram line keeps its image path and attachments", () => {
  const src = { name: "tg", glob: "x", format: "telegram-channel" as const };
  const line = JSON.stringify({ type: "user", message: { content: [{ type: "text", text:
    `<channel source="plugin:telegram:telegram" chat_id="1" message_id="300" user="o" user_id="42" ts="2026-11-18T10:00:00.000Z" image_path="/tmp/inbox/a.jpg">\nthis screenshot shows the search\n</channel>` +
    `<channel source="plugin:telegram:telegram" chat_id="1" message_id="301" user="o" user_id="42" ts="2026-11-18T10:01:00.000Z" attachment_kind="document" attachment_file_id="F1" attachment_name="spec.pdf" attachment_mime="application/pdf">\nthe spec\n</channel>` }] } });
  const out = oa.parseLine(line, src, "42");
  expect(out.map((m) => m.files)).toEqual([[{ kind: "image", path: "/tmp/inbox/a.jpg" }], [{ kind: "document", name: "spec.pdf", file_id: "F1" }]]);
});

test("chain: a new goal's picture is copied under owner-files/G<n> and the ask is the first chain row", async () => {
  const src = join(process.env.AGENTNET_HOME!, "inbox"); mkdirSync(src, { recursive: true });
  const pic = join(src, "shot.jpg"); writeFileSync(pic, "JPEGDATA");
  const g = (await oa.ingest(msg("310", "build the prompts library like this screenshot", T0, [{ kind: "image", path: pic }]), cfg, T0))!;
  const row = db().query("SELECT files_json FROM owner_msgs WHERE msg_id = '310'").get() as { files_json: string };
  const files = JSON.parse(row.files_json) as { path: string; kind: string }[];
  expect(files[0]!.path).toBe(join(dir("data"), "owner-files", `G${g}`, "shot.jpg"));
  expect(readFileSync(files[0]!.path, "utf8")).toBe("JPEGDATA");
  expect(chain(g)).toEqual([{ msg_id: "310", role: "ask" }]);
});

test("chain: a follow-up is a detail row; an approval joins the goal whose job closed last and makes no goal", async () => {
  reply = (sys, input) => (input = `${sys}\n${input}`).includes("His goals") && input.includes("wider") ? `{"kind":"goal","list":[],"about":null,"follow_up":${/^(\d+):/m.exec(input.split(/His goals[^\n]*\n/)[1]!)![1]}}` : '{"kind":"goal","list":[],"about":null}';
  const g1 = (await oa.ingest(msg("320", "design the library page with saved prompts"), cfg, T0))!;
  const g2 = (await oa.ingest(msg("321", "make the agent card cost line live", T0 + 1000), cfg, T0 + 1000))!;
  expect(await oa.ingest(msg("322", "make the cost line wider on the agent card", T0 + 2000), cfg, T0 + 2000)).toBe(g2);
  expect(chain(g2)).toEqual([{ msg_id: "321", role: "ask" }, { msg_id: "322", role: "detail" }]);
  const d = await agent(["board"], `Goal: G${g1}\n`);
  closeJob(d.id, T0 + 3000);
  reply = () => '{"kind":"approval","list":[],"about":null}';
  const before = (db().query("SELECT COUNT(*) AS c FROM owner_goals").get() as { c: number }).c;
  expect(await oa.ingest(msg("323", "Good put these on implementation", T0 + 4000), cfg, T0 + 4000)).toBe(g1);
  expect((db().query("SELECT COUNT(*) AS c FROM owner_goals").get() as { c: number }).c).toBe(before);
  expect(chain(g1)).toEqual([{ msg_id: "320", role: "ask" }, { msg_id: "323", role: "approval" }]);
});

test("chain: links are explicit only; no msg-id guess, no word overlap; a child inherits its boss's goal", async () => {
  const g1 = (await oa.ingest(msg("6260", "build the trail page exactly like the board"), cfg, T0))!;
  const g2 = (await oa.ingest(msg("6262", "make the asks page show proof links for every finished goal"), cfg, T0))!;
  await agent(["port it"], "# Brief\nFrom Telegram msg 6260: the trail page.\n");
  await agent(["page"], "# Brief\nWe build an asks page that shows proof links for every finished goal, with push.\n");
  expect(oa.linksOf(g1)).toEqual([]); expect(oa.linksOf(g2)).toEqual([]);
  const boss = await agent(["lead"], `Goal: G${g1}\n`);
  expect(oa.linksOf(g1).map((l) => l.how)).toEqual(["cited"]);
  const child = await agent(["part"], "# Brief\nno goal line here\n", boss.name);
  expect(oa.linksOf(g1).filter((l) => l.agent === child.name).map((l) => l.how)).toEqual(["inherited"]);
});

const callJson = (who: string, path: string, body: unknown) =>
  app.request(`/api/v1/agentnet${path}`, { method: "POST", headers: { authorization: `Bearer ${tok[who] ?? who}`, "content-type": "application/json" }, body: JSON.stringify(body) });
test("context: an agent queries its own job's goal by part; any goal by id; files features and designs back", async () => {
  const pic = join(process.env.AGENTNET_HOME!, "inbox", "ref.png"); mkdirSync(join(process.env.AGENTNET_HOME!, "inbox"), { recursive: true }); writeFileSync(pic, "PNG");
  const g = (await oa.ingest(msg("330", "build the prompt library with fill-in chips", T0, [{ kind: "image", path: pic }]), cfg, T0))!;
  const past = await agent(["design it"], `Goal: G${g}\n`);
  st.emit({ agent: past.id, type: "StepClosed", data: { n: 1, evidence: [{ kind: "commit", value: "abc1234", ok: true }] }, source: "mcp", ts: T0 + 500 }); st.flush();
  closeJob(past.id, T0 + 1000);
  const now = await agent(["build it"], `Goal: G${g}\n`);
  const own = await call(now.name, "GET", "/context");
  expect(own.status).toBe(200);
  const v = await own.json() as any;
  expect(v.goal.id).toBe(g);
  expect(v.owner.map((m: any) => [m.role, m.text])).toEqual([["ask", "build the prompt library with fill-in chips"]]);
  expect(v.owner[0].files[0].path).toContain(join("owner-files", `G${g}`));
  expect(v.jobs.map((x: any) => x.agent)).toEqual([now.name, past.name]); // newest first
  expect(v.jobs[1].state).toBe("done"); expect(v.jobs[1].commits).toEqual(["abc1234"]);
  const txt = (part: string, who = now.name) => Promise.resolve(call(who, "GET", `/context?goal=G${g}&format=text${part ? `&part=${part}` : ""}`)).then((r) => r.text());
  const index = await txt("");
  for (const p of ["owner", "decisions", "features", "designs", "jobs"]) expect(index).toContain(p);
  expect(index).toContain("1 message, 1 file"); expect(index).not.toContain("fill-in chips");
  const owner = await txt("owner");
  expect(owner).toContain("build the prompt library with fill-in chips"); expect(owner).toContain(join("owner-files", `G${g}`, "ref.png")); expect(owner).not.toContain(past.name);
  expect(await txt("jobs")).toContain(past.name);
  // filing back: a feature line and a design picture land on the job's goal
  expect((await callJson(now.name, "/context/add", { kind: "feature", text: "a saved prompt has fill-in chips" })).status).toBe(201);
  const board = join(process.env.AGENTNET_HOME!, "board.png"); writeFileSync(board, "PNG2");
  const d = await (await callJson(now.name, "/context/add", { kind: "design", text: board })).json() as any;
  expect(d.path).toBe(join(dir("data"), "owner-files", `G${g}`, "board.png")); expect(existsSync(d.path)).toBe(true);
  expect(await txt("features")).toContain("a saved prompt has fill-in chips");
  expect(await txt("designs")).toContain(d.path);
  expect((await call(now.name, "GET", "/context?part=nope")).status).toBe(422);
  const none = await agent(["x"], "# Brief\nnothing\n");
  expect(await (await call(none.name, "GET", "/context?format=text")).text()).toContain("no owner goal");
  expect((await callJson(none.name, "/context/add", { kind: "feature", text: "x" })).status).toBe(422);
  expect((await call(none.name, "GET", "/context?goal=99999")).status).toBe(404);
});

test("goal id: spawn and job_open need a goal (given, cited or inherited); root makes one with POST /goals", async () => {
  process.env.AGENTNET_REQUIRE_GOAL_ID = "1";
  try {
    const made = await (await callJson("root", "/goals", { text: "clean up the old test folders" })).json() as any;
    expect(made.goal).toBeGreaterThan(0);
    expect((await callJson("root", "/goals", { text: "x" })).status).toBe(422);
    expect(oa.goalRequired("# Brief\nno line\n", null, "root")).toContain("every job names its goal");
    expect(oa.goalRequired("", `G${made.goal}`, "root")).toBeNull();
    expect(oa.goalRequired(`Goal: G${made.goal}\n`, null, "root")).toBeNull();
    expect(oa.goalRequired("", "G999999", "root")).toContain("no goal G999999");
    const lead = await agent(["lead"], `Goal: G${made.goal}\n`);
    expect(oa.goalRequired("", null, lead.name)).toBeNull(); // a child of a linked job inherits
    const w = await agent(["w"], `Goal: G${made.goal}\n`);
    st.emit({ agent: w.id, type: "JobClosed", data: { outcome: "done", reason: "done", msg_id: null }, source: "service" }); st.flush();
    const refused = await callJson("root", "/jobs", { agent: w.name, goal: "next job is done when x works" });
    expect(refused.status).toBe(422); expect(JSON.stringify(await refused.json())).toContain("goal");
    expect((await callJson("root", "/jobs", { agent: w.name, goal: "next job is done when x works", goal_id: `G${made.goal}`, steps: ["x"] })).status).toBe(201);
    expect(oa.linksOf(made.goal).filter((l) => l.agent === w.name).length).toBe(2);
  } finally { process.env.AGENTNET_REQUIRE_GOAL_ID = "0"; }
});

test("panel: goal works list with counts, one goal whole with picture urls, files only from the data folders", async () => {
  const { asksPanelRoutes } = await import("../src/net/asksPanel");
  const papp = new Hono<Env>(); const papi = new Hono<Env>(); asksPanelRoutes(papi); papp.route("/api/v1", papi);
  const pic = join(process.env.AGENTNET_HOME!, "inbox", "p.png"); mkdirSync(join(process.env.AGENTNET_HOME!, "inbox"), { recursive: true }); writeFileSync(pic, "PNGDATA");
  const g = (await oa.ingest(msg("340", "a library page like this picture\nsecond line", T0, [{ kind: "image", path: pic }]), cfg, T0))!;
  await agent(["build"], `Goal: G${g}\n`);
  const list = await (await papp.request("/api/v1/agentnet-panel/goal-works?limit=5")).json() as any;
  const row = list.goals.find((x: any) => x.id === g);
  expect(row.text).toBe("a library page like this picture");
  expect(row.counts).toEqual({ owner: 1, files: 1, features: 0, designs: 0, jobs: 1 });
  const one = await (await papp.request(`/api/v1/agentnet-panel/goal-works/${g}`)).json() as any;
  const url = one.owner[0].files[0].url as string;
  expect(await (await papp.request(url)).text()).toBe("PNGDATA");
  expect((await papp.request(`/api/v1/agentnet-panel/goal-works/${g}/file?path=${encodeURIComponent(pic)}`)).status).toBe(404); // the inbox is not a data folder
  expect((await papp.request("/api/v1/agentnet-panel/goal-works/999999")).status).toBe(404);
});

test("goal titles: root's title, else the newest job's line, else the message cut on a word", async () => {
  const { asksPanelRoutes } = await import("../src/net/asksPanel");
  const papp = new Hono<Env>(); const papi = new Hono<Env>(); asksPanelRoutes(papi); papp.route("/api/v1", papi);
  const long = "please make the works tab list every goal like the sidekick works do and give each one a short title";
  const g = (await oa.ingest(msg("350", long), cfg, T0))!;
  const title = async () => ((await (await papp.request("/api/v1/agentnet-panel/goal-works?limit=50")).json()) as any).goals.find((x: any) => x.id === g).title as string;
  const cut = await title();
  expect(cut.endsWith("…")).toBe(true);
  expect(cut.length).toBeLessThanOrEqual(61);
  expect(long.startsWith(cut.slice(0, -1) + " ")).toBe(true); // cut between words, never inside one
  const made = rt.createAgent({ name: "ch-title", boss: "root", job: "Works tab goal rows", goal: "g", by: "test" }, T0); tok["ch-title"] = made.token;
  await call("ch-title", "POST", "/hello");
  const bp = join(process.env.AGENTNET_HOME!, "brief-ch-title.md"); writeFileSync(bp, `Goal: G${g}\n`);
  rt.startJob(made.id, { by: "root", goal: "fixture job", brief: bp, steps: ["x"] }, T0);
  expect(await title()).toBe("Works tab goal rows");
  expect((await callJson("ch-title", `/goals/${g}/title`, { title: "Goals as work rows" })).status).toBe(403);
  expect((await callJson("root", `/goals/${g}/title`, { title: "  " })).status).toBe(422);
  expect((await callJson("root", "/goals/999999/title", { title: "Goals as work rows" })).status).toBe(404);
  const set = await callJson("root", `/goals/G${g}/title`, { title: "Goals as work rows" });
  expect(set.status).toBe(200);
  expect(await title()).toBe("Goals as work rows");
  expect(oa.goalById(g)!.text).toBe(long); // the owner's words stay as the ask
});

test("goal msgs: root files owner messages on a goal, the first one on an empty chain is the ask; unknown ids are refused", async () => {
  const other = (await oa.ingest(msg("360", "a goal that took the message first"), cfg, T0))!;
  await oa.ingest(msg("361", "and a follow-up line on it", T0 + 1000), cfg, T0 + 1000);
  const made = await (await callJson("root", "/goals", { text: "Goal rows on the works tab", msgs: ["360"] })).json() as any;
  expect(chain(made.goal)).toEqual([{ msg_id: "360", role: "ask" }]);
  expect(chain(other).map((c) => c.msg_id)).not.toContain("360"); // a message sits on one goal
  expect((await callJson(`w-none`, `/goals/${made.goal}/msgs`, { ids: ["361"] })).status).toBe(401);
  expect((await callJson("root", `/goals/${made.goal}/msgs`, { ids: ["999999"] })).status).toBe(404);
  const r = await callJson("root", `/goals/G${made.goal}/msgs`, { ids: ["361"] });
  expect(r.status).toBe(200); expect(((await r.json()) as any).attached).toEqual(["361"]);
  expect(chain(made.goal)).toEqual([{ msg_id: "360", role: "ask" }, { msg_id: "361", role: "detail" }]);
  expect((db().query("SELECT goal_id FROM owner_msgs WHERE msg_id = '361'").get() as any).goal_id).toBe(made.goal);
});

test("goal evidence: shots, commits with subject and files, and file paths come from the linked jobs' steps; done reports are features", async () => {
  const { asksPanelRoutes } = await import("../src/net/asksPanel");
  const papp = new Hono<Env>(); const papi = new Hono<Env>(); asksPanelRoutes(papi); papp.route("/api/v1", papi);
  const repo = mkdtempSync(join(tmpdir(), "an-ev-repo-")), git = (...a: string[]) => Bun.spawnSync(["git", "-C", repo, ...a], { stdout: "pipe", stderr: "pipe" });
  git("init", "-q"); git("config", "user.email", "t@t"); git("config", "user.name", "t");
  writeFileSync(join(repo, "a.ts"), "x"); mkdirSync(join(repo, "web")); writeFileSync(join(repo, "web", "b.vue"), "y");
  git("add", "-A"); git("commit", "-q", "-m", "feat: rows for goals");
  const sha = new TextDecoder().decode(git("rev-parse", "HEAD").stdout).trim();
  const shot = join(repo, "shot.png"); writeFileSync(shot, "PNGSHOT"); const note = join(repo, "notes.md"); writeFileSync(note, "n");
  const g = (await oa.ingest(msg("370", "show what the work made on the goal"), cfg, T0))!;
  const made = rt.createAgent({ name: "ch-ev", boss: "root", job: "evidence job", goal: "g", project: repo, by: "test" }, T0); tok["ch-ev"] = made.token;
  await call("ch-ev", "POST", "/hello");
  const bp = join(process.env.AGENTNET_HOME!, "brief-ch-ev.md"); writeFileSync(bp, `Goal: G${g}\n`);
  rt.startJob(made.id, { by: "root", goal: "fixture job", brief: bp, steps: ["build it"] }, T0);
  expect((await callJson("ch-ev", "/steps/done", { evidence: [`commit: ${sha.slice(0, 8)}`, `shot: ${shot}`, `file: ${note}`] })).status).toBe(200);
  expect((await callJson("ch-ev", "/report", { summary: "Goal rows are live with their shots.", state: "done" })).status).toBeLessThan(300);
  const v = oa && (await import("../src/net/ownerContext")).goalContext(g)!;
  expect(v.code).toEqual([{ sha: sha.slice(0, 8), subject: "feat: rows for goals", files: ["a.ts", "web/b.vue"], agent: "ch-ev", job: 1 }]);
  expect(v.shots.map((x) => x.path)).toEqual([shot]);
  expect(v.files.map((x) => x.path)).toEqual([note]);
  expect(v.features.map((f) => f.text)).toContain("Goal rows are live with their shots.");
  const one = await (await papp.request(`/api/v1/agentnet-panel/goal-works/${g}`)).json() as any;
  expect(await (await papp.request(one.shots[0].url)).text()).toBe("PNGSHOT"); // a shot of a linked job is served
  expect((await papp.request(`/api/v1/agentnet-panel/goal-works/${g}/file?path=${encodeURIComponent(note)}`)).status).toBe(404); // a file: path is listed, not served
  const text = await (await call("root", "GET", `/context?goal=G${g}&part=jobs&format=text`)).text();
  expect(text).toContain("feat: rows for goals"); expect(text).toContain("web/b.vue"); expect(text).toContain(note);
  expect(await (await call("root", "GET", `/context?goal=G${g}&part=designs&format=text`)).text()).toContain(shot);
});

test("decisions: step_done and done-report decision fields show under the job's goal in `context decisions`", async () => {
  const g = (await oa.ingest(msg("340", "make agents pull their goal context first"), cfg, T0))!;
  const a = await agent(["write the test", "make it pass"], `Goal: G${g}\n`);
  const proof = join(process.env.AGENTNET_HOME!, "proof-ctxfirst.txt"); writeFileSync(proof, "x");
  const stepRes = await callJson(a.name, "/steps/done", { evidence: [`file: ${proof}`], goal: "red test", decisions: [{ chosen: "STEPCHOICE one", rejected: "STEPREJECT two", why: "STEPWHY three" }], gotchas: ["STEPGOTCHA four"] });
  expect(stepRes.status).toBe(200);
  expect((await callJson(a.name, "/steps/done", { evidence: [`file: ${proof}`] })).status).toBe(200);
  const rep = await callJson(a.name, "/report", { summary: "REPORTLINE all done", state: "done", decisions: ["REPORTCHOICE five"], result: "ok" });
  expect(rep.status).toBeLessThan(300);
  const other = await agent(["x"], "# Brief\nno goal\n"); // the done report ends a's token: read as another agent (any goal by id)
  const txt = await (await call(other.name, "GET", `/context?goal=G${g}&format=text&part=decisions`)).text();
  for (const w of ["STEPCHOICE one", "STEPREJECT two", "STEPWHY three", "STEPGOTCHA four", "REPORTCHOICE five"]) expect(txt).toContain(w);
  expect(await (await call(other.name, "GET", `/context?goal=G${g}&format=text`)).text()).toContain("2 decision lines from 2 notes"); // one from the step note, one from the report note
});

test("spawn answers goal_ids, the goals its first job linked, so spawn-agent.sh can name them in the boot prompt", async () => {
  const g = (await oa.ingest(msg("350", "every agent reads its goal first"), cfg, T0))!;
  const brief = join(process.env.AGENTNET_HOME!, "brief-spawn-goal.md"); writeFileSync(brief, `# Brief\nGoal: G${g}\n## Steps\n1. one\n`);
  const r = await (await callJson("root", "/spawn", { name: "ch-spawned-1", job: "spawn with a goal", brief })).json() as any;
  expect(r.goal_ids).toEqual([g]);
  const none = await (await callJson("root", "/spawn", { name: "ch-spawned-2", job: "spawn with no goal" })).json() as any;
  expect(none.goal_ids).toEqual([]);
});

// AGENT-681: the goal read of the Sidekick built the whole goal once more for each shot (72 shots: 600 ms)
test("goal read: the cost does not grow with the number of shots (one goal build per request)", async () => {
  const { asksPanelRoutes } = await import("../src/net/asksPanel");
  const { goalContext } = await import("../src/net/ownerContext");
  const papp = new Hono<Env>(); const papi = new Hono<Env>(); asksPanelRoutes(papi); papp.route("/api/v1", papi);
  const g = (await oa.ingest(msg("690", "the panel opens slowly on a goal with many screenshots"), cfg, T0))!;
  const a = await agent(["shoot it"], `Goal: G${g}\n`);
  const shots = Array.from({ length: 6 }, (_, i) => { const p = join(process.env.AGENTNET_HOME!, `perf-${i}.png`); writeFileSync(p, "PNG"); return p; });
  expect((await callJson(a.name, "/steps/done", { evidence: shots.map((p) => `shot: ${p}`) })).status).toBe(200);
  const d = db(), real = d.query; let n = 0;
  d.query = ((sql: string) => { n++; return real.call(d, sql); }) as typeof d.query;
  try {
    goalContext(g); const once = n; n = 0;
    const one = await (await papp.request(`/api/v1/agentnet-panel/goal-works/${g}`)).json() as any;
    expect(one.shots.filter((x: any) => x.url).length).toBe(6);
    expect(n).toBe(once);
  } finally { d.query = real; }
});
