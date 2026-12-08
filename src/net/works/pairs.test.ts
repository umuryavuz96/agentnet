// Before/after pairs on a design frame (G871, owner: "embed this on the screenshot of design of a work in sidekick"): a step's
// shot evidence attaches the "after" to the matching frame, work_draft link design.pairs does it by hand, and the frame says what changed.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-works-pairs-"));
const { Database } = await import("bun:sqlite");
const { useDatabase } = await import("../../core/db");
const { agentnetRoutes, createAgent } = await import("../routes");
const { worksRoutes } = await import("./routes");
const { frameView, overview, setPicturesRoot } = await import("./pictures");
const { setMarker } = await import("./picturesRoutes");
const { attachShots, fillPairs, oneLine } = await import("./pairs");
const { joinJob } = await import("./workJobs");
const st = await import("../store");
const { toLegacy } = await import("../mount");
import type { Env } from "../../core/http";
import type { Evidence } from "../jobs";

const FIX = join(import.meta.dir, "../../../test/fixtures/design/SAMPLEFILE");
const pics = mkdtempSync(join(tmpdir(), "an-pairs-pics-")), shots = mkdtempSync(join(tmpdir(), "an-pairs-shots-"));
setPicturesRoot(pics);
setMarker(async () => []);
afterAll(() => { setPicturesRoot(null); setMarker(null); rmSync(pics, { recursive: true, force: true }); rmSync(shots, { recursive: true, force: true }); });

const app = new Hono<Env>(); const api = new Hono<Env>(); worksRoutes(api); agentnetRoutes(api); app.route("/api/v1", api);
const req = (path: string, init?: RequestInit) => app.request("/api/v1" + path, init);
let agent: { id: string; token: string };
const tool = (b: unknown) => req("/agentnet/works/draft", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${agent.token}` }, body: JSON.stringify(b) });
beforeEach(() => { useDatabase(new Database(":memory:")); st._reset(); agent = createAgent({ name: "builder", by: "t" }); });

/** A fixture picture copied under a name of its own. */
const shot = (name: string, from: 1 | 2 | 4) => { const p = join(shots, name); copyFileSync(join(FIX, `12-${from}.png`), p); return p; };
const proof = (value: string, ok: boolean | null = true): Evidence => ({ kind: "shot", value, ok });
/** A tracked work with one screenshot frame called "home", and job 1 of the agent on it. */
async function work() {
  const id = (await (await tool({ op: "track", title: "Home page" })).json() as { id: number }).id;
  await tool({ op: "link", id, design: { add: [shot("home.png", 1)] } });
  joinJob(id, agent.id, "builder", 1, "tracker");
  return { id, pid: overview(id).frames[0]!.id };
}
/** The bytes behind a panel URL, through the same /v1 rewrite the server runs (mount.ts). */
const bytesAt = async (url: string) => { const u = new URL(url, "http://x"); return new Uint8Array(await (await app.request(toLegacy(u.pathname)! + u.search)).arrayBuffer()); };

describe("a step's shot attaches the after picture to the matching frame", () => {
  test("the page id names the frame: before is the frame's picture, after is the shot, the note is the summary", async () => {
    const { id, pid } = await work();
    const after = shot("x-1920.png", 2);
    expect(attachShots(agent.id, 1, null, [proof(`${after} page: home`)], "Moves the button up.\nSecond line.", "builder")).toEqual([{ work: id, frame: pid }]);
    const pair = frameView(id, pid)!.pair!;
    expect(pair.summary).toBe("Moves the button up.");
    expect(pair.by).toBe("builder");
    expect(await bytesAt(pair.beforeUrl)).toEqual(new Uint8Array(readFileSync(join(FIX, "12-1.png"))));
    expect(await bytesAt(pair.afterUrl)).toEqual(new Uint8Array(readFileSync(join(FIX, "12-2.png"))));
  });

  test("the file name names the frame too; a -before shot of the same step is the before", async () => {
    const { id, pid } = await work();
    attachShots(agent.id, 1, null, [proof(shot("home-before.png", 4)), proof(shot("home-after.png", 2))], "", "builder");
    const pair = frameView(id, pid)!.pair!;
    expect(await bytesAt(pair.beforeUrl)).toEqual(new Uint8Array(readFileSync(join(FIX, "12-4.png"))));
    expect(await bytesAt(pair.afterUrl)).toEqual(new Uint8Array(readFileSync(join(FIX, "12-2.png"))));
  });

  test("no pair for another page, a failed proof, the frame's own picture, or a job on no work", async () => {
    const { id, pid } = await work();
    expect(attachShots(agent.id, 1, null, [proof(`${shot("a.png", 2)} page: settings`)], "", "builder")).toEqual([]);
    expect(attachShots(agent.id, 1, null, [proof(`${shot("home-2.png", 2)}`, false)], "", "builder")).toEqual([]);
    expect(attachShots(agent.id, 1, null, [proof(shot("home-3.png", 1))], "", "builder")).toEqual([]);
    expect(attachShots(agent.id, 2, null, [proof(shot("home-4.png", 2))], "", "builder")).toEqual([]);
    expect(frameView(id, pid)!.pair).toBeNull();
  });

  test("the done report gives the summary only to a pair that has none", async () => {
    const { id, pid } = await work();
    attachShots(agent.id, 1, null, [proof(shot("home-5.png", 2))], "", "builder");
    fillPairs(agent.id, 1, "The header is one row now. Tests pass.");
    expect(frameView(id, pid)!.pair!.summary).toBe("The header is one row now.");
    fillPairs(agent.id, 1, "Other words.");
    expect(frameView(id, pid)!.pair!.summary).toBe("The header is one row now.");
  });
});

describe("work_draft link design.pairs", () => {
  type A = { design: { pairs: { saved: number; dropped: { pair: number; why: string }[] } } };
  test("the agent attaches a pair with its own before and summary", async () => {
    const { id, pid } = await work();
    const a = await (await tool({ op: "link", id, design: { pairs: [{ frame: String(pid), before: shot("old.png", 4), after: shot("new.png", 2), summary: "Bigger title" }] } })).json() as A;
    expect(a.design.pairs).toEqual({ saved: 1, dropped: [] });
    expect(frameView(id, pid)!.pair!.summary).toBe("Bigger title");
  });
  test("a wrong frame, a missing picture and an after equal to before are named", async () => {
    const { id, pid } = await work();
    const a = await (await tool({ op: "link", id, design: { pairs: [{ frame: "999", after: shot("n1.png", 2) }, { frame: String(pid), after: "/no/such.png" }, { frame: String(pid), after: shot("n2.png", 1) }] } })).json() as A;
    expect(a.design.pairs.saved).toBe(0);
    expect(a.design.pairs.dropped.map((d) => d.why)).toEqual(["frame names no tracked frame", "after: no such file", "after is the same picture as before"]);
    expect(frameView(id, pid)!.pair).toBeNull();
  });
});

test("over the API: step_done with a shot attaches the pair, the done report gives its summary", async () => {
  const post = (path: string, body: unknown) => req(`/agentnet${path}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${agent.token}` }, body: JSON.stringify(body) });
  createAgent({ name: "root", by: "t" });
  agent = createAgent({ name: "ui-1", by: "t", boss: "root", job: "home page", goal: "g" });
  expect((await post("/plan", { steps: ["build the home page"] })).status).toBe(200);
  const id = (await (await tool({ op: "track", title: "Home" })).json() as { id: number }).id;
  await tool({ op: "link", id, design: { add: [shot("home.png", 1)] } });
  const pid = overview(id).frames[0]!.id;
  expect((await post("/steps/done", { evidence: [`shot: ${shot("home-api.png", 2)} page: home`] })).status).toBe(200);
  expect(frameView(id, pid)!.pair).toMatchObject({ by: "ui-1", summary: "" });
  expect((await post("/report", { summary: "The home header is one row now. More text.", state: "done" })).status).toBe(200);
  expect(frameView(id, pid)!.pair!.summary).toBe("The home header is one row now.");
});

test("oneLine: the first sentence of the first line, never over 160 characters", () => {
  expect(oneLine("  Adds v0.8 notes.  It also does more.\nnext")).toBe("Adds v0.8 notes.");
  expect(oneLine("x".repeat(300))).toHaveLength(160);
  expect(oneLine(undefined)).toBe("");
});
