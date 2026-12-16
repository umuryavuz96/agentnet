import { beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keepEnv } from "../../test/env-keep"; keepEnv(); // the agents folder the file sets goes back at its end

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "sd-proofr-"));
const agents = mkdtempSync(join(tmpdir(), "sd-proofr-agents-"));
process.env.AGENTNET_AGENTS_DIR = agents;
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase } = await import("../core/db");
const { tracing } = await import("../core/http");
type Env = import("../core/http").Env;
const st = await import("./store");
const rt = await import("./routes");
const sc = await import("./scores");

const api = new Hono<Env>(); rt.agentnetRoutes(api); sc.agentnetScoreRoutes(api);
const app = new Hono<Env>(); app.use("*", tracing); app.route("/api/v1", api);
const tok: Record<string, string> = {};
const call = (who: string, method: string, path: string, body?: unknown) =>
  app.request(`/api/v1/agentnet${path}`, { method, headers: { authorization: `Bearer ${tok[who] ?? who}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
const j = async (r: Response) => ({ status: r.status, body: await r.json().catch(() => null) as Record<string, any> | null });
const shot = join(agents, "a.png"); writeFileSync(shot, "png");

beforeAll(() => {
  useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:"));
  tok.root = rt.createAgent({ name: "root", job: "t", by: "test" }).token;
  for (const n of ["ui-1", "ui-2", "other-1"]) tok[n] = rt.createAgent({ name: n, boss: "root", job: "t", goal: "g", by: "test", standing: true }, Date.now() - 3600_000).token;
  mkdirSync(join(agents, "types", "ui"), { recursive: true });
});

describe("proof setting over the API", () => {
  test("the agent sets and reads its own; another agent may not; root may; a bad shape is refused", async () => {
    expect((await j(await call("ui-1", "GET", "/agents/ui-1/proof"))).body).toEqual({ proof: null, from: "none" });
    const put = await j(await call("ui-1", "PUT", "/agents/ui-1/proof", { proof: { kinds: ["shot"], at: "step", taste: "dark" } }));
    expect(put.status).toBe(200); expect(put.body).toEqual({ proof: { kinds: ["shot"], at: "step", taste: "dark" }, from: "agent" });
    expect((await call("other-1", "PUT", "/agents/ui-1/proof", { proof: null })).status).toBe(403);
    expect((await call("root", "GET", "/agents/ui-1/proof")).status).toBe(200);
    expect((await call("ui-1", "PUT", "/agents/ui-1/proof", { proof: { kinds: ["photo"] } })).status).toBe(422);
    expect(rt.agentPath("/api/v1/agentnet/agents/ui-1/proof")).toBe(true);
  });
  test("start text: the handover answer carries the proof block", async () => {
    const h = await j(await call("root", "GET", "/agents/ui-1/handover"));
    expect(h.status).toBe(200); expect(String(h.body!.lines)).toContain("Proof chosen for you (from the agent setting)");
    expect(String(h.body!.lines)).toContain("Taste: dark");
  });
  test("at step: step_done without a shot is refused with the plain reason; a shot or a missing line closes it", async () => {
    expect((await call("ui-1", "POST", "/plan", { steps: ["build the page", "check the page", "write the note"] })).status).toBe(200);
    const no = await j(await call("ui-1", "POST", "/steps/done", { evidence: ["none: nothing to show"] }));
    expect(no.status).toBe(422); expect(String(no.body!.detail)).toContain("needs the proof chosen for you");
    expect(String(no.body!.detail)).toContain("missing: shot");
    expect((await call("ui-1", "POST", "/steps/done", { evidence: [`shot: ${shot}`] })).status).toBe(200);
    expect((await call("ui-1", "POST", "/steps/done", { evidence: ["missing: shot this machine has no screen"] })).status).toBe(200);
  });
  test("at job: the done report is refused until each chosen kind is in the job", async () => {
    expect((await call("root", "PUT", "/agents/ui-2/proof", { proof: { kinds: ["shot", "test"] } })).status).toBe(200);
    expect((await call("ui-2", "POST", "/plan", { steps: ["build it", "test it"] })).status).toBe(200);
    expect((await call("ui-2", "POST", "/steps/done", { evidence: [`shot: ${shot}`] })).status).toBe(200); // at job: a step needs no chosen kind of its own
    expect((await call("ui-2", "POST", "/steps/done", { evidence: ["none: talked it over"] })).status).toBe(200);
    const no = await j(await call("ui-2", "POST", "/report", { summary: "done", state: "done" }));
    expect(no.status).toBe(409); expect(String(no.body!.detail)).toContain("Missing: a test result");
  });
});

describe("review 19050: a respawn keeps the agent's own setting", () => {
  test("set on gen 1, gen 2 reads it from agent", async () => {
    tok["keep-1"] = rt.createAgent({ name: "keep-1", boss: "root", job: "t", by: "test" }).token;
    expect((await call("keep-1", "PUT", "/agents/keep-1/proof", { proof: { kinds: ["report"] } })).status).toBe(200);
    const old = rt.byName("keep-1")!; st.emit({ agent: old.id, type: "AgentGone", data: { reason: "test" }, source: "service" }); st.flush();
    rt.createAgent({ name: "keep-1", boss: "root", job: "t2", by: "test" });
    const { proofOf } = await import("./proofSetting");
    expect(rt.byName("keep-1")!.gen).toBe(2);
    expect(proofOf("keep-1")).toEqual({ proof: { kinds: ["report"], at: "job" }, from: "agent" });
  });
});
