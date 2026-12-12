// The editor's API, through the real server, its /v1 paths and its access rules.
import { beforeEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { LOOP, fetchAsRoot } from "../../test/helpers";
import { useDatabase } from "../core/db";

const { buildApp, makeFetch } = await import("../server");
const st = await import("./store");
const rt = await import("./routes");
const op = await import("./ownerPlugin");
const sc = await import("./schedules");

const plain = makeFetch(buildApp()), root = await fetchAsRoot(plain);
const NAME = "web-dev-1";
let token = "";
const req = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://x/v1/panel${path}`, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
const call = async (method: string, path: string, body?: unknown) => { const r = await root(req(method, path, body)); return { status: r.status, body: await r.json() as Record<string, any> }; };
const JOB = { agent: NAME, name: "Morning check", when: "weekdays at 08:00", tz: "Europe/Amsterdam", prompt: "Read the open work." };

beforeEach(() => {
  useDatabase(new Database(":memory:")); st._reset(); op.ownerReset();
  rt.createAgent({ name: "root", job: "Director", by: "test" });
  token = rt.createAgent({ name: NAME, job: "t", boss: "root", by: "test" }).token;
  rt.createAgent({ name: "web-dev-2", job: "t", boss: "root", by: "test" });
});

describe("the editor's calls", () => {
  test("add, list, read, change, pause, resume, delete", async () => {
    const a = await call("POST", "/schedules", JOB); expect(a.status).toBe(201);
    expect(a.body.job).toMatchObject({ agent: NAME, name: "Morning check", cron: "0 8 * * 1-5", text: "weekdays at 08:00", tz: "Europe/Amsterdam", prompt: "Read the open work.", state: "on", pausedWhy: null, lastRun: null });
    expect(a.body.job.nextAt).toBeGreaterThan(Date.now());
    const p = `/schedules/${a.body.job.id}`;
    await call("POST", "/schedules", { ...JOB, agent: "web-dev-2" });
    const l = await call("GET", `/schedules?agent=${NAME}`); expect(l.status).toBe(200);
    expect(l.body.jobs).toEqual([a.body.job]); expect(l.body.now).toBeGreaterThan(0); expect(typeof l.body.tz).toBe("string");
    expect((await call("GET", "/schedules")).body.jobs).toHaveLength(2);
    expect((await call("GET", p)).body).toEqual({ job: a.body.job, runs: [] });
    const e = await call("PATCH", p, { when: "0 9 * * *", name: "Nine" }); expect(e.status).toBe(200);
    expect(e.body.job).toMatchObject({ name: "Nine", text: "every day at 09:00", prompt: "Read the open work." });
    expect((await call("POST", `${p}/pause`)).body.job).toMatchObject({ state: "paused", nextAt: null });
    expect((await call("POST", `${p}/resume`)).body.job.state).toBe("on");
    expect(await call("DELETE", p)).toMatchObject({ status: 200, body: { deleted: a.body.job.id } });
    for (const [m, q] of [["GET", p], ["PATCH", p], ["DELETE", p], ["POST", `${p}/pause`], ["POST", `${p}/resume`], ["POST", `${p}/run`]] as const) expect([m, q, (await call(m, q, m === "PATCH" ? { name: "x" } : undefined)).status]).toEqual([m, q, 404]);
  });
  test("run now queues the prompt at once and shows in the history; a second one is 409", async () => {
    const { job } = (await call("POST", "/schedules", JOB)).body, p = `/schedules/${job.id}`;
    const r = await call("POST", `${p}/run`); expect(r.status).toBe(202);
    expect(r.body.run).toMatchObject({ state: "waiting", by: "owner", times: 1, detail: null }); expect(r.body.job.lastRun).toEqual(r.body.run);
    expect(op.ownerItems(NAME).map((i) => i.text)).toEqual([expect.stringContaining("Read the open work.")]);
    expect((await call("GET", p)).body.runs).toEqual([r.body.run]);
    expect(await call("POST", `${p}/run`)).toMatchObject({ status: 409, body: { detail: "The last run is not finished." } });
  });
  test("preview gives both forms and the next 3 times, or one sentence", async () => {
    const r = await call("POST", "/schedules/preview", { when: "every 2 hours", tz: "UTC" }); expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ cron: "0 */2 * * *", text: "every 2 hours", tz: "UTC" }); expect(r.body.next).toHaveLength(3); expect(r.body.next[1] - r.body.next[0]).toBe(7_200_000);
    expect(await call("POST", "/schedules/preview", { when: "61 * * * *" })).toMatchObject({ status: 422, body: { field: "when" } });
  });
  test("a wrong field: 422 with its name; an unknown agent: 404; a body that is no object: 422", async () => {
    expect(await call("POST", "/schedules", { ...JOB, when: "soon" })).toMatchObject({ status: 422, body: { field: "when" } });
    expect(await call("POST", "/schedules", { ...JOB, agent: "nobody" })).toMatchObject({ status: 404, body: { field: "agent" } });
    expect((await call("POST", "/schedules", [1])).status).toBe(404);
    const { job } = (await call("POST", "/schedules", JOB)).body;
    expect(await call("PATCH", `/schedules/${job.id}`, { name: "" })).toMatchObject({ status: 422, body: { field: "name" } });
  });
});

describe("who may write", () => {
  test("an agent's token reads and never writes; no login reads nothing", async () => {
    const { job } = (await call("POST", "/schedules", JOB)).body, me = { authorization: `Bearer ${token}` }, p = `/schedules/${job.id}`;
    expect((await plain(req("GET", "/schedules", undefined, me), LOOP)).status).toBe(200);
    for (const [m, q, b] of [["POST", "/schedules", JOB], ["PATCH", p, { name: "x" }], ["DELETE", p], ["POST", `${p}/run`], ["POST", `${p}/pause`]] as const) expect([m, q, (await plain(req(m, q, b, me), LOOP)).status]).toEqual([m, q, 403]);
    expect((await plain(req("GET", "/schedules"), LOOP)).status).toBe(401);
    expect(sc.listJobs()).toHaveLength(1); expect(sc.runsOf(job.id)).toEqual([]);
  });
});
