// The agent on a tracked work reads its design (owner, 4 Dec: "how agent easily take this into account when tracking of the job
// started ?"): op get on a tracked work gives frames with a picture path, boxes and the plan; a box the owner refers reaches the
// agent with its crop path and box details; a design change the agent did not make reaches it as one message.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-works-read-"));
const { Database } = await import("bun:sqlite");
const { db, useDatabase } = await import("../../core/db");
const { createAgent } = await import("../routes");
const { worksRoutes } = await import("./routes");
const { setReadDoor } = await import("../sources/index");
const { fixtureDoor } = await import("./sourceRead");
const { overview, setPicturesRoot, frameView } = await import("./pictures");
const { recheck, setMarker, idleMarking } = await import("./picturesRoutes");
const { refsBlock, REFS_OPEN, REFS_CLOSE } = await import("./refs");
const { flushDesignNotes } = await import("./designNotes");
const { _resetMarking } = await import("./marking");
const st = await import("../store");
import type { Env } from "../../core/http";

const FIX = join(import.meta.dir, "../../../test/fixtures/design");
const pics = mkdtempSync(join(tmpdir(), "an-read-pics-"));
setPicturesRoot(pics);
setMarker(async () => []);
afterAll(() => { setPicturesRoot(null); setReadDoor(null); setMarker(null); rmSync(pics, { recursive: true, force: true }); });

const app = new Hono<Env>(); const api = new Hono<Env>(); worksRoutes(api); app.route("/api/v1", api);
const req = (path: string, init?: RequestInit) => app.request("/api/v1" + path, init);
const json = (method: string, body: unknown, token?: string) => ({ method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
const URL1 = "https://www.figma.com/design/SAMPLEFILE/App?node-id=12-1";
const SHOT = join(FIX, "SAMPLEFILE/12-3.png");

let agent: { id: string; token: string; name: string };
const tool = (b: unknown, token = agent.token) => req("/agentnet/works/draft", json("POST", b, token));
const inbox = () => db().query("SELECT body FROM messages WHERE to_agent = ? ORDER BY id").all(agent.id) as { body: string }[];
beforeEach(() => { _resetMarking(); useDatabase(new Database(":memory:")); st._reset(); setReadDoor(fixtureDoor(FIX)); agent = { ...createAgent({ name: "director", by: "t" }), name: "director" }; });
const track = async () => (await (await tool({ op: "track", title: "iOS sign-in" })).json() as { id: number }).id;
const PLAN = { nodes: [{ name: "SignInView", group: "Screens", change: "add" }, { name: "AuthAPI", group: "Data", change: "keep" }], edges: [{ from: "SignInView", to: "AuthAPI" }] };

interface ReadAnswer {
  work: { id: number; title: string; status: string };
  design: { frames: { id: number; name: string; source: string; state: string; picture: string | null; size: { w: number; h: number }; version: string; compare: { percent: number | null }; change: unknown; boxes: { key: string; name: string; kind: string; text: string; rect: { x: number; y: number; w: number; h: number }; changed: boolean }[] }[]; shows: string };
  code: { rev: number; approved: boolean; graph: { nodes: { name: string }[] } } | null;
  next: string;
}

describe("op get on a tracked work", () => {
  test("gives each frame with a picture path the agent can Read, its boxes, and the plan", async () => {
    const id = await track();
    expect((await tool({ op: "link", id, design: { add: [URL1, SHOT] }, plan: PLAN })).status).toBe(200);
    const r = await tool({ op: "get", id });
    expect(r.status).toBe(200);
    const a = await r.json() as ReadAnswer;
    expect(a.work).toMatchObject({ id, title: "iOS sign-in" });
    expect(a.design.frames.length).toBe(2);
    for (const f of a.design.frames) { expect(f.picture).toBeTruthy(); expect(existsSync(f.picture!)).toBe(true); expect(f.state).toBe("tracked"); }
    const tree = a.design.frames.find((f) => f.source !== "screen")!;
    expect(tree.boxes.length).toBeGreaterThan(0);
    const b = tree.boxes[0]!;
    expect(typeof b.name).toBe("string"); expect(b.kind).toMatch(/^(text|button|field|image|group)$/);
    expect(b.rect.w).toBeGreaterThan(0);
    expect(a.code).toMatchObject({ rev: 1, approved: false });
    expect(a.code!.graph.nodes.map((n) => n.name)).toEqual(["SignInView", "AuthAPI"]);
    expect(a.design.shows).toContain("2 frames");
  });

  test("a work with no frame and no plan answers empty, not a refusal", async () => {
    const id = await track();
    const a = await (await tool({ op: "get", id })).json() as ReadAnswer;
    expect(a.design.frames).toEqual([]);
    expect(a.code).toBeNull();
  });

  test("an agent whose chat is not attached cannot read the work", async () => {
    const id = await track();
    const other = createAgent({ name: "web-dev-x", by: "t" });
    const r = await tool({ op: "get", id }, other.token);
    expect(r.status).toBe(403);
  });
});

describe("a box the owner refers", () => {
  test("the prompt block carries the crop path and the box name, kind, text and frame", async () => {
    const id = await track();
    await tool({ op: "link", id, design: { add: [URL1] } });
    const f = overview(id).frames[0]!, v = frameView(id, f.id)!, b = v.boxes.find((x) => x.w > 4 && x.h > 4)!;
    const made = await req("/agentnet-panel/refs", json("POST", {
      kind: "design-node", source: "design", workId: id, target: { work: String(id), picture: String(f.id), key: b.key },
      selector: { type: "rect", x: b.x, y: b.y, w: b.w, h: b.h, of: { w: v.version.w, h: v.version.h } }, version: { id: v.version.id, at: v.version.at }, label: `${f.name} › ${b.name}` }));
    expect(made.status).toBe(200);
    const refId = (await made.json() as { ref: { id: string } }).ref.id;
    const block = refsBlock([refId], agent.id)!;
    const list = JSON.parse(block.slice(REFS_OPEN.length, -REFS_CLOSE.length)) as Record<string, unknown>[];
    const one = list[0]!;
    expect(existsSync(one.crop as string)).toBe(true);
    expect(one.frame).toEqual({ id: f.id, name: f.name, picture: expect.any(String) });
    expect(one.box).toEqual({ key: b.key, name: b.name, kind: b.kind, text: b.text });
  });
});

describe("a design change the agent did not make", () => {
  test("the owner's pasted screenshot reaches the attached agent as one message", async () => {
    const id = await track();
    const png = await Bun.file(SHOT).arrayBuffer();
    expect((await req(`/agentnet-panel/works/${id}/pictures`, { method: "POST", headers: { "content-type": "image/png" }, body: png })).status).toBe(200);
    flushDesignNotes();
    const lines = inbox().filter((m) => m.body.startsWith("[design-change]"));
    expect(lines.length).toBe(1);
    expect(lines[0]!.body).toContain(`"work":${id}`);
    expect(lines[0]!.body).toContain("op get");
  });

  test("a new version of a frame reaches the agent as one message with what changed", async () => {
    const id = await track();
    await tool({ op: "link", id, design: { add: [URL1] } });
    flushDesignNotes();
    expect(inbox().filter((m) => m.body.startsWith("[design-change]"))).toEqual([]); // its own link is no news
    const pid = overview(id).frames[0]!.id;
    // the source now gives another frame's tree for the same node: a new version
    setReadDoor(async (p, t, a) => fixtureDoor(FIX)(p, t, { ...a, nodeId: "12:2" }));
    expect(await recheck(id, pid)).toBe(true);
    flushDesignNotes();
    const lines = inbox().filter((m) => m.body.startsWith("[design-change]"));
    expect(lines.length).toBe(1);
    expect(lines[0]!.body).toMatch(/"changed":\d+/);
  });

  test("changes inside one burst are one message", async () => {
    const id = await track();
    const png = new Uint8Array(await Bun.file(SHOT).arrayBuffer());
    for (let i = 0; i < 2; i++) await req(`/agentnet-panel/works/${id}/pictures`, { method: "POST", headers: { "content-type": "image/png" }, body: png });
    flushDesignNotes();
    expect(inbox().filter((m) => m.body.startsWith("[design-change]")).length).toBe(1);
  });
});

// ---------- marking state (brief 4 Dec: op get says when boxes are still being marked) ----------
type Marker = Parameters<typeof setMarker>[0];
const VISION = [
  { x: 10, y: 10, w: 200, h: 40, kind: "text" as const, name: "Sign in", confidence: 0.9 },
  { x: 10, y: 60, w: 200, h: 60, kind: "image" as const, name: "Logo", confidence: 0.9 },
];
/** A marker the test settles by hand: the picture stays "marking" until `finish` runs. */
function slowMarker() {
  let finish!: (b: typeof VISION | null) => void;
  const gate = new Promise<typeof VISION | null>((r) => { finish = r; });
  setMarker((async () => gate) as Marker);
  return finish;
}
const designMsgs = () => inbox().filter((m) => m.body.startsWith("[design-change]"));
type MarkFrame = ReadAnswer["design"]["frames"][number] & { marking?: string };
const frames = async (id: number) => ((await (await tool({ op: "get", id })).json()) as ReadAnswer).design.frames as MarkFrame[];

describe("marking state of a frame", () => {
  test("op get right after op link says marking; after marking it says marked with boxes and text", async () => {
    const finish = slowMarker();
    const id = await track();
    expect((await tool({ op: "link", id, design: { add: [SHOT] } })).status).toBe(200);
    const early = (await frames(id))[0]!;
    expect(early.marking).toBe("marking");
    expect(early.boxes).toEqual([]);
    finish(VISION);
    await idleMarking();
    const late = (await frames(id))[0]!;
    expect(late.marking).toBe("marked");
    expect(late.boxes.length).toBe(2);
    // the name holds the visible text for a vision box: text carries it the same way as a tree box
    expect(late.boxes.find((b) => b.kind === "text")!.text).toBe("Sign in");
    expect(late.boxes.find((b) => b.kind === "image")!.text).toBe("");
  });

  test("a frame with a node tree is marked at once", async () => {
    const id = await track();
    await tool({ op: "link", id, design: { add: [URL1] } });
    const f = (await frames(id))[0]!;
    expect(f.marking).toBe("marked");
    expect(f.boxes.length).toBeGreaterThan(0);
  });

  test("a failed marking says failed, with no boxes", async () => {
    const finish = slowMarker();
    const id = await track();
    await tool({ op: "link", id, design: { add: [SHOT] } });
    finish(null);
    await idleMarking();
    const f = (await frames(id))[0]!;
    expect(f.marking).toBe("failed");
    expect(f.boxes).toEqual([]);
  });

  test("the agent gets one message when marking ends, and the message names the frame and its state", async () => {
    const finish = slowMarker();
    const id = await track();
    await tool({ op: "link", id, design: { add: [SHOT] } });
    flushDesignNotes();
    expect(designMsgs()).toEqual([]); // its own link is no news; marking has not ended
    finish(VISION);
    await idleMarking();
    flushDesignNotes();
    const msgs = designMsgs();
    expect(msgs.length).toBe(1);
    expect(msgs[0]!.body).toContain('"marking":"marked"');
    expect(msgs[0]!.body).toContain("boxes are ready");
    expect(msgs[0]!.body).toContain("op get");
  });

  test("a failed marking reaches the agent as one message that says failed", async () => {
    const finish = slowMarker();
    const id = await track();
    await tool({ op: "link", id, design: { add: [SHOT] } });
    finish(null);
    await idleMarking();
    flushDesignNotes();
    const msgs = designMsgs();
    expect(msgs.length).toBe(1);
    expect(msgs[0]!.body).toContain('"marking":"failed"');
  });

  test("the owner's paste: the first message says marking, the second says the boxes are ready", async () => {
    const finish = slowMarker();
    const id = await track();
    const png = await Bun.file(SHOT).arrayBuffer();
    await req(`/agentnet-panel/works/${id}/pictures`, { method: "POST", headers: { "content-type": "image/png" }, body: png });
    flushDesignNotes();
    expect(designMsgs().length).toBe(1);
    expect(designMsgs()[0]!.body).toContain('"marking":"marking"');
    finish(VISION);
    await idleMarking();
    flushDesignNotes();
    expect(designMsgs().length).toBe(2);
    expect(designMsgs()[1]!.body).toContain('"marking":"marked"');
    expect(designMsgs()[1]!.body).toContain("boxes are ready");
  });
});

describe("AGENT-955: Capture the app screen", () => {
  const capture = (id: number, pid: number) => req(`/agentnet-panel/works/${id}/pictures/${pid}/capture`, { method: "POST" });
  const read = async (id: number, pid: number) => await (await req(`/agentnet-panel/works/${id}/pictures/${pid}`)).json() as { captureBy: string | null };

  test("the attached agent gets one message that names the frame", async () => {
    const id = await track();
    await tool({ op: "link", id, design: { add: [URL1, SHOT] } });
    const [, second] = overview(id).frames;
    expect((await read(id, second!.id)).captureBy).toBe("director");
    const r = await capture(id, second!.id);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ agent: "director" });
    expect(inbox().map((m) => m.body)).toEqual([`Capture the app screen for frame 02 ${second!.name} and link it to this work.`]);
  });

  test("no attached agent: 409 with the reason, and no message", async () => {
    const id = await track();
    await tool({ op: "link", id, design: { add: [URL1] } });
    db().run("DELETE FROM work_chats WHERE work_id = ?", [id]);
    const pid = overview(id).frames[0]!.id;
    expect((await read(id, pid)).captureBy).toBeNull();
    const r = await capture(id, pid);
    expect(r.status).toBe(409);
    expect((await r.json() as { detail: string }).detail).toBe("No agent is attached to this work.");
    expect(inbox()).toEqual([]);
  });
});
