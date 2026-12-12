// The API and the command of the flows, through the real server: its /v1 paths, its access rules and `agentnet team run|runs|stop`.
import { afterAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Database } from "bun:sqlite";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fetchAsRoot, rootToken } from "../../test/helpers";
import { ROOT } from "../core/config";
import { useDatabase } from "../core/db";
import * as rt from "../net/routes";
import * as st from "../net/store";
import { buildApp, makeFetch } from "../server";
import { flowCmd } from "./flowCli";
import { _resetFlows, _setStarter } from "./flows";
import { checkPack, packsDir } from "./load";

const EXAMPLE = join(import.meta.dir, "../../examples/packs/web-feature"), plain = makeFetch(buildApp()), root = await fetchAsRoot(plain);
const req = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://x/v1/panel${path}`, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
const call = async (method: string, path: string, body?: unknown) => { const r = await root(req(method, path, body)); return { status: r.status, body: await r.json() as Record<string, any> }; };
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: plain });
const GOOD = { pack: "web-feature", task: "Add a save button.", project: ROOT };
let token = "";
afterAll(() => { server.stop(true); _resetFlows(); rmSync(packsDir(), { recursive: true, force: true }); });
beforeEach(() => {
  _resetFlows(); useDatabase(new Database(":memory:")); st._reset(); _setStarter(() => new Promise(() => {}));
  rt.createAgent({ name: "root", job: "Director", by: "test" }); token = rt.createAgent({ name: "web-dev-1", boss: "root", job: "t", by: "test" }).token;
  const dir = join(packsDir(), "web-feature"); rmSync(packsDir(), { recursive: true, force: true }); mkdirSync(packsDir(), { recursive: true }); cpSync(EXAMPLE, dir, { recursive: true });
  const c = checkPack(dir); if (!c.ok) throw new Error("bad example");
  writeFileSync(`${dir}.json`, JSON.stringify({ name: "web-feature", version: "1.0.0", source: EXAMPLE, commit: null, digest: c.pack.digest, hooks_ok: false, accepted_at: 1 }));
});

describe("/v1/panel/flows", () => {
  test("start, list, read, stop", async () => {
    const a = await call("POST", "/flows", GOOD); expect(a.status).toBe(201); expect(a.body.run).toMatchObject({ pack: "web-feature", flow: "build", state: "running", step: "design" });
    const id = a.body.run.id; expect((await call("GET", "/flows")).body.runs).toEqual([a.body.run]);
    const one = await call("GET", `/flows/${id}`); expect(one.body.run).toEqual(a.body.run); expect(one.body.steps).toMatchObject([{ run_id: id, n: 1, step: "design", state: "starting" }]);
    const s = await call("POST", `/flows/${id}/stop`); expect(s.status).toBe(200); expect(s.body.run.state).toBe("stopped");
    expect((await call("POST", `/flows/${id}/stop`)).status).toBe(409);
  });
  test("a refusal carries its status, its reason and the field", async () => {
    expect((await call("POST", "/flows", { ...GOOD, pack: "other" })).status).toBe(404); expect((await call("GET", "/flows/9")).status).toBe(404); expect((await call("POST", "/flows/9/stop")).status).toBe(404);
    const e = await call("POST", "/flows", { ...GOOD, project: 7 }); expect(e.status).toBe(422); expect(e.body.field).toBe("project");
    writeFileSync(join(packsDir(), "web-feature", "types/builder/rules.md"), "x"); expect((await call("POST", "/flows", GOOD)).status).toBe(409);
  });
  test("an agent cannot start or stop a run", async () => {
    const h = { authorization: `Bearer ${token}` };
    for (const p of ["/flows", "/flows/1/stop"]) expect((await plain(req("POST", p, GOOD, h))).status).toBe(403);
    expect((await plain(req("POST", "/flows", GOOD))).status).toBe(401);
  });
});

describe("agentnet team run, runs, stop", () => {
  const cli = async (word: "run" | "runs" | "stop", ...args: string[]) => {
    const out: string[] = [], log = spyOn(console, "log").mockImplementation((...x) => { out.push(x.join(" ")); }), err = spyOn(console, "error").mockImplementation((...x) => { out.push(x.join(" ")); });
    try { const code = await flowCmd(word, args, { panel: `http://127.0.0.1:${server.port}/api/v1/agentnet-panel`, headers: { "content-type": "application/json", authorization: `Bearer ${await rootToken()}` } }); return { code, out: out.join("\n") }; }
    finally { log.mockRestore(); err.mockRestore(); }
  };
  test("run with and without the flow name, the list, one run, stop", async () => {
    const a = await cli("run", "web-feature", "Add a save button.", "--project", ROOT); expect(a).toMatchObject({ code: 0 }); expect(a.out).toContain("run 1");
    const g = (await call("GET", "/flows/1")).body.run.goal_id;
    expect((await cli("run", "web-feature/build", "Add a save button.", "--project", ROOT, "--goal", `G${g}`)).code).toBe(0);
    expect((await call("GET", "/flows/2")).body.run.goal_id).toBe(g);
    const l = await cli("runs"); expect(l.code).toBe(0); expect(l.out).toContain("web-feature/build"); expect(l.out.split("\n")).toHaveLength(2);
    expect((await cli("runs", "1")).out).toContain("design"); expect((await cli("stop", "1")).out).toContain("stopped");
  });
  test("a wrong call says how to use it, and a refusal gives its reason", async () => {
    expect((await cli("run", "web-feature")).code).toBe(2); expect((await cli("run", "web-feature", "Add a save button.")).code).toBe(2); expect((await cli("stop")).code).toBe(2); expect((await cli("runs", "x")).code).toBe(2);
    expect((await cli("run", "web-feature", "Add a save button.", "--project", ROOT, "--goal", "x")).code).toBe(2);
    const e = await cli("run", "other", "Add a save button.", "--project", ROOT); expect(e.code).toBe(1); expect(e.out).toContain("other");
  });
});
