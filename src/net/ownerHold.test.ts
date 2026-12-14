// G710: an owner's turn stop holds the agent until the owner types to it or presses Resume.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { setTerminal } from "../runtime/terminal";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "sd-owner-hold-"));
delete process.env.AGENTNET_OWNER_NAME; // the words under test say "The owner"

const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase } = await import("../core/db");
const { tracing } = await import("../core/http");
type Env = import("../core/http").Env;
const st = await import("./store");
const rt = await import("./routes");
const ct = await import("./controls");
const oc = await import("./ownerChat");
const op = await import("./ownerPlugin");

const tmux: import("./windows").Tmux = { run: () => ({ code: 0, out: "" }) };
setTerminal({ tmux }); afterAll(() => setTerminal(null));
const app = new Hono<Env>(); app.use("*", tracing);
const api = new Hono<Env>(); ct.agentControlRoutes(api, { spawn: () => {}, tmux, kill: () => {} }); oc.ownerChatRoutes(api); rt.agentnetRoutes(api);
app.route("/api/v1", api);

let dbh: InstanceType<typeof Database>;
beforeEach(() => {
  dbh = new Database(":memory:"); useDatabase(dbh); st._reset(); op.ownerReset();
  rt.createAgent({ name: "lead-1", boss: "root", job: "t", by: "test" });
  rt.createAgent({ name: "ctl-agent", boss: "lead-1", job: "t", by: "test" });
});

afterAll(() => op.ownerReset()); // bun runs all test files in one process

const row = (n: string) => rt.byName(n)!;
const snap = () => st.get(row("ctl-agent").id)!;
const owner = (path: string, body?: unknown) => app.request(`/api/v1/agentnet/agents/ctl-agent${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
const asAgent = (method: string, path: string, body?: unknown) => app.request(`/api/v1/agentnet${path}`, { method, headers: { authorization: `Bearer ${readFileSync(row("ctl-agent").token_file!, "utf8").trim()}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
const say = (text: string, now = Date.now()) => { const out = rt.enqueueMessage(row("lead-1"), row("ctl-agent"), text, "info", null, text, now); st.flush(); return out; };
const stateOf = (id: number) => (dbh.query("SELECT state FROM messages WHERE id = ?").get(id) as { state: string }).state;
const polled = async (wait = 0) => ((await (await asAgent("GET", `/poll?wait=${wait}`)).json()) as { messages: { id: number; body: string }[] }).messages.map((m) => m.body);
const lastTo = (n: string) => dbh.query("SELECT subject, body FROM messages WHERE to_agent = ? ORDER BY id DESC LIMIT 1").get(row(n).id) as { subject: string; body: string };

describe("owner stop holds the agent", () => {
  test("after stop, a message is held and the waiting poll is not woken with it", async () => {
    expect((await owner("/stop")).status).toBe(200);
    const t0 = Date.now(), poll = polled(1);
    const out = say("new boss: root");
    expect(out.state).toBe("held");
    expect(await poll).toEqual([]);
    expect(Date.now() - t0).toBeGreaterThan(900); // it waited the whole poll: nothing woke it
    expect(snap().ownerHoldAt).toBeGreaterThan(0);
  });

  test("a message that still waits at the stop is held too", async () => {
    const { id } = say("sent just before the stop");
    await owner("/stop");
    expect(stateOf(id!)).toBe("held");
    expect(await polled()).toEqual([]);
  });

  test("Resume delivers the held messages in id order and clears the hold", async () => {
    await owner("/stop");
    const a = say("first").id!, b = say("second").id!;
    const r = await owner("/resume");
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ agent: "ctl-agent", resumed: true });
    expect([stateOf(a), stateOf(b)]).toEqual(["queued", "queued"]);
    expect(await polled()).toEqual(["first", "second"]);
    await asAgent("POST", "/inbox", {});
    expect([stateOf(a), stateOf(b)]).toEqual(["read", "read"]);
    expect(snap().ownerHoldAt ?? null).toBeNull();
    expect(say("after").state).toBe("queued");
  });

  test("the owner's chat message releases the hold", async () => {
    await owner("/stop");
    const id = say("held one").id!;
    expect(stateOf(id)).toBe("held");
    expect((await owner("/prompt", { text: "go on", nonce: "n1" })).status).toBe(200);
    expect(stateOf(id)).toBe("queued");
    expect(snap().ownerHoldAt ?? null).toBeNull();
    expect(await polled()).toEqual(["held one"]);
  });

  test("a held message does not expire, and the cap of a gone agent does not drop it", async () => {
    await owner("/stop");
    const now = Date.now() - 48 * 3600_000;
    const ids = Array.from({ length: 101 }, (_, i) => say(`m${i}`, now).id);
    expect(ids.filter((x) => x === null)).toEqual([]);
    expect(stateOf(ids[0]!)).toBe("held");
    await owner("/resume");
    expect(stateOf(ids[0]!)).toBe("queued");
    expect(stateOf(ids[100]!)).toBe("queued");
  });

  test("a hello (a service restart, a plugin reload) keeps the hold", async () => {
    await owner("/stop");
    const id = say("held").id!;
    await asAgent("POST", "/hello", { session: "s1" });
    expect(stateOf(id)).toBe("held");
    st._reset(); // the fold is read again from the database, as after a restart
    expect(snap().ownerHoldAt).toBeGreaterThan(0);
  });

  test("the boss hears 'interrupted' and that the agent waits; a despawn still says 'closed'", async () => {
    await owner("/stop");
    const m = lastTo("lead-1");
    expect(m.subject).toBe("admin: interrupt ctl-agent");
    expect(m.body).toMatch(/^The owner interrupted the turn of ctl-agent from the agentnet panel at .* ctl-agent waits for the owner\.$/);
    expect(m.body).not.toContain("stopped");
    await owner("/despawn");
    expect(lastTo("lead-1").body).toMatch(/^The owner closed ctl-agent from the agentnet panel at /);
  });

  test("Resume on an agent that is not held changes nothing", async () => {
    const r = await owner("/resume");
    expect(await r.json()).toMatchObject({ resumed: false });
  });
});

describe("a turn that starts during a hold (G728)", () => {
  const started = (data: Record<string, unknown>) => asAgent("POST", "/events", { events: [{ type: "TurnStarted", data: { turn: "t9", ...data }, dedup: "turn:t9:start" }] });
  const abortAfter = async () => ((await (await asAgent("GET", "/poll?wait=0")).json()) as { abort?: string }).abort;
  /** A plugin that can abort and polls, held by the owner, with the stop's own cut already fetched. */
  const held = async () => {
    await asAgent("POST", "/hello", { session: "s1", caps: ["owner-chat", "owner-abort"] });
    await abortAfter(); // a poll: the plugin counts as polling
    await owner("/stop");
    await abortAfter();
  };

  test("a turn that starts by itself is aborted and the hold stays", async () => {
    await held();
    const id = say("held mail").id!;
    await started({ by: "other" });
    expect(await abortAfter()).toBe("t9");
    expect(snap().ownerHoldAt).toBeGreaterThan(0);
    expect(stateOf(id)).toBe("held");
  });

  test("a prompt typed in the terminal releases the hold", async () => {
    await held();
    const id = say("held mail").id!;
    await started({ by: "typed" });
    expect(snap().ownerHoldAt ?? null).toBeNull();
    expect(stateOf(id)).toBe("queued");
    expect(await abortAfter()).toBeUndefined();
  });

  test("owner chat, or an older plugin with no `by`: no abort, the hold stays", async () => {
    for (const data of [{ by: "chat" }, {}]) {
      await held();
      await started(data);
      expect(await abortAfter()).toBeUndefined();
      expect(snap().ownerHoldAt).toBeGreaterThan(0);
    }
  });

  test("an agent that is not held is never aborted", async () => {
    await asAgent("POST", "/hello", { session: "s1", caps: ["owner-chat", "owner-abort"] });
    await abortAfter();
    await started({ by: "other" });
    expect(await abortAfter()).toBeUndefined();
  });
});
