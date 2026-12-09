// G874 (AGENT-1020): one standing setting for a single agent or a whole team. A standing team makes its members and later joiners
// standing. The existing rules read the agents row: a standing agent is not finished on a report and never sleeps.
import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-standing-"));
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { db, useDatabase } = await import("../src/core/db");
const { tracing } = await import("../src/core/http");
type Env = import("../src/core/http").Env;
type SpawnInput = import("../src/net/routes").SpawnInput;
const st = await import("../src/net/store");
const rt = await import("../src/net/routes");
const sc = await import("../src/net/scores");
const tm = await import("../src/net/teams");
const sl = await import("../src/net/sleep");
const fin = await import("../src/net/finish");
const { row } = await import("../src/net/stream");

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
const tok: Record<string, string> = {};
const post = (who: string, path: string, body: unknown) =>
  app.request(`/api/v1/agentnet${path}`, { method: "POST", headers: { authorization: `Bearer ${tok[who]}`, "content-type": "application/json" }, body: JSON.stringify(body) });
const set = (body: unknown, who = "root") => post(who, "/standing", body);
let n = 0;
function make(i: Partial<SpawnInput> = {}) {
  const name = i.name ?? `s-${++n}`;
  const made = rt.createAgent({ boss: "root", job: "t", goal: "g", by: "root", ...i, name });
  tok[name] = made.token;
  return { name, id: made.id };
}
const standing = (name: string) => fin.isStanding(rt.byName(name)!);
const team = (...members: string[]) => tm.createTeam({ name: `team ${++n}`, lead: members[0]!, members }).id;

beforeAll(() => { useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:")); make({ name: "root", director: true, boss: undefined }); });
beforeAll(async () => { await post("root", "/hello", {}); });
beforeEach(() => { st.ensureSchema(); });

describe("one agent", () => {
  test("on and off; the stream row shows it", async () => {
    const a = make();
    expect((await set({ agent: a.name, on: true })).status).toBe(200);
    expect(standing(a.name)).toBe(true);
    expect(row(st.get(a.id)!)).toMatchObject({ standing: true, standingSwitch: true });
    expect(row(st.get(rt.byName("root")!.id)!)).toMatchObject({ standing: true, standingSwitch: false });
    expect(sl.neverSleeps(a.name, 0)).toBe("role");
    expect((await set({ agent: a.name, on: false })).status).toBe(200);
    expect(standing(a.name)).toBe(false);
    expect(row(st.get(a.id)!).standing).toBe(false);
  });
  test("only the director sets it", async () => {
    const a = make();
    expect((await set({ agent: a.name, on: true }, a.name)).status).toBe(403);
    expect(standing(a.name)).toBe(false);
  });
  test("refused: the director, a channel member, a terminal session, no such name, both targets", async () => {
    const m = make({ kind: "member" }), t = make({ origin: "terminal" });
    expect((await set({ agent: "root", on: false })).status).toBe(422);
    expect(standing("root")).toBe(true);
    expect((await set({ agent: m.name, on: true })).status).toBe(422);
    expect((await set({ agent: t.name, on: true })).status).toBe(422);
    expect((await set({ agent: "nobody-here", on: true })).status).toBe(404);
    expect((await set({ team: "nobody-team", on: true })).status).toBe(404);
    expect((await set({ agent: m.name, team: "x", on: true })).status).toBe(422);
    expect((await set({ agent: make().name })).status).toBe(422);
  });
});

describe("the rules", () => {
  test("a switched agent is not finished on its done report", async () => {
    const a = make();
    await post(a.name, "/hello", {});
    rt.startJob(a.id, { by: "root", goal: "fixture job", steps: ["x"] });
    await set({ agent: a.name, on: true });
    expect((await post(a.name, "/steps/done", { evidence: ["none: fixture"] })).status).toBe(200);
    const r = await post(a.name, "/report", { summary: "Done: fixture.", state: "done" });
    expect(r.status).toBe(200);
    expect(((await r.json()) as { finished?: unknown }).finished).toBeUndefined();
    expect(st.get(a.id)!.life).toBe("live");
  });
});

describe("a team", () => {
  test("covers its members and later joiners, and switches back", async () => {
    const a = make(), b = make(), id = team(a.name, b.name);
    expect((await set({ team: id, on: true })).status).toBe(200);
    expect(tm.getTeam(id)!.standing).toBe(true);
    expect([standing(a.name), standing(b.name)]).toEqual([true, true]);
    const c = make(); tm.addMember(id, c.name);
    expect(standing(c.name)).toBe(true);
    expect((await set({ team: id, on: false })).status).toBe(200);
    expect(tm.getTeam(id)!.standing).toBe(false);
    expect([standing(a.name), standing(b.name), standing(c.name)]).toEqual([false, false, false]);
    const d = make(); tm.addMember(id, d.name);
    expect(standing(d.name)).toBe(false);
  });
  test("a member name that spawns after the switch is standing", async () => {
    const a = make(), id = team(a.name);
    tm.addMember(id, "later-name");
    await set({ team: id, on: true });
    make({ name: "later-name" });
    expect(standing("later-name")).toBe(true);
  });
  test("off keeps a member of another standing team standing", async () => {
    const a = make(), b = make(), one = team(a.name, b.name), two = team(b.name);
    await set({ team: one, on: true }); await set({ team: two, on: true });
    await set({ team: one, on: false });
    expect([standing(a.name), standing(b.name)]).toEqual([false, true]);
  });
  test("a channel member of the team is left as it is", async () => {
    const a = make(), m = make({ kind: "member" }), id = team(a.name, m.name);
    await set({ team: id, on: true });
    expect([standing(a.name), standing(m.name)]).toEqual([true, false]);
  });
});
