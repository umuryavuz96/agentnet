// The service's side of link chips: it keeps the cards the plugins post, puts them on chat items, and asks another live
// agent for a link whose chat cannot read it.
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "sd-linkcards-"));
process.env.AGENTNET_HOME ??= dir;
process.env.AGENTNET_CLAUDE_HOME = join(dir, "claude");
delete process.env.TMUX;
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase } = await import("../core/db");
const { tracing } = await import("../core/http");
type Env = import("../core/http").Env;
type FeedItem = import("./feed").FeedItem;
const st = await import("./store");
const rt = await import("./routes"); // first of the net modules, as the other tests do: no import cycle
const lc = await import("./linkCards");
const lm = await import("./linkMeta");
const oc = await import("./ownerChat");
const lv = await import("./liveness");
const { redactText } = await import("./feed");
const { projectDir } = await import("../runtime/claude");
const { setSiteKeys } = await import("../../plugin/shared/providers");
const { SOURCES } = await import("./sources/index");
const routesWaker = lc.setLinkWaker(() => {}); afterAll(() => { lc.setLinkWaker(routesWaker); lc.linksReset(); setSiteKeys({}); }); // the learnt keys are process-wide: no other test file may see them

const THREAD = "18c2f0a1b2c3d4e5", LINK = `https://mail.google.com/mail/u/0/#inbox/${THREAD}`, ISSUE = "https://example.atlassian.net/browse/ABC-1";
const CARD = { title: "Plan", status: "Unread", owner: "sam@example.com" };
const item = (text: string, over: Partial<FeedItem> = {}): FeedItem => ({ id: "a1", ts: 1000, kind: "assistant", text, ...over });
let woke: string[] = [];
beforeEach(() => { lc.linksReset(); woke = []; lc.setLinkWaker((n) => woke.push(n)); });
/** A polling agent whose plugin reads links through these servers. */
function agent(name: string, servers: string[] = ["claude.ai Gmail"], polling = true) {
  const id = `${name}#${Math.random()}`; lc.setLinkCapable(name, id, true); lc.linkPosted(name, { servers }); if (polling) lv.pollOpened(id); return name;
}

describe("posted cards", () => {
  test("a card goes on every item that has its link, under the address as written; the item itself is left alone", async () => {
    lc.linkPosted("lc-1", { cards: [{ url: LINK, card: CARD }] });
    const other = `https://mail.google.com/mail/u/2/#all/${THREAD}`, one = item(`See ${LINK}.`), two = item(`[the mail](${other}) and https://example.com/x`, { id: "a2" }), three = item("nothing here", { id: "a3" });
    const out = await lc.linked([one, two, three], "lc-1");
    expect(out[0]!.links).toEqual({ [LINK]: CARD });
    expect(out[1]!.links).toEqual({ [other]: CARD });
    expect(out[2]).toBe(three);
    expect("links" in one).toBe(false);
  });
  test("an item waits for a read that runs, so it shows filled the first time", async () => {
    lc.linkPosted("lc-1", { pending: [LINK] });
    setTimeout(() => lc.linkPosted("lc-1", { cards: [{ url: LINK, card: CARD }] }), 60);
    const t0 = Date.now(), out = await lc.linked([item(LINK)], "lc-1", 2_000);
    expect(out[0]!.links).toEqual({ [LINK]: CARD });
    expect(Date.now() - t0).toBeGreaterThanOrEqual(50);
  });
  test("it waits no longer than the limit, and not at all when told not to", async () => {
    lc.linkPosted("lc-1", { pending: [LINK] });
    let t0 = Date.now(); expect((await lc.linked([item(LINK)], "lc-1", 80))[0]!.links).toBeUndefined();
    expect(Date.now() - t0).toBeLessThan(1_000);
    t0 = Date.now(); await lc.linked([item(LINK)], "lc-1", 0); expect(Date.now() - t0).toBeLessThan(30);
  });
  test("a reply that is only just written waits a moment for the plugin's word that it is reading", async () => {
    agent("lc-1");
    setTimeout(() => lc.linkPosted("lc-1", { pending: [LINK] }), 40);
    setTimeout(() => lc.linkPosted("lc-1", { cards: [{ url: LINK, card: CARD }] }), 90);
    expect((await lc.linked([item(LINK, { ts: Date.now() })], "lc-1", 2_000))[0]!.links).toEqual({ [LINK]: CARD });
    const t0 = Date.now(); await lc.linked([item(`https://mail.google.com/mail/u/0/#inbox/${"b".repeat(16)}`, { ts: Date.now() - 60_000 })], "lc-1", 2_000);
    expect(Date.now() - t0).toBeLessThan(100); // an old item waits for nothing
  });
  test("what a plugin posts is cleaned: control characters, length, secrets; a card without a title is none", async () => {
    lc.linkPosted("lc-1", { cards: [{ url: LINK, card: { title: "a\u0007\nb " + "t".repeat(500), status: 7, owner: "token=abcdef123", extra: "x" } }, { url: ISSUE, card: { status: "Done" } }, { url: "https://example.com", card: CARD }, "junk"] });
    const out = (await lc.linked([item(`${LINK} ${ISSUE} https://example.com`)], "lc-1"))[0]!.links!;
    expect(Object.keys(out)).toEqual([LINK]);
    expect(out[LINK]!.title.startsWith("a b ttt")).toBe(true); expect(out[LINK]!.title.length).toBe(200);
    expect(out[LINK]).toEqual({ title: out[LINK]!.title, owner: "token=•••" });
    lc.linkPosted("lc-1", "junk"); lc.linkPosted("lc-1", null);
  });
  test("a card is used for five minutes; a later miss does not take it away", async () => {
    lc.linkPosted("lc-1", { cards: [{ url: LINK, card: CARD }] }, 1_000);
    lc.linkPosted("lc-1", { cards: [{ url: LINK, card: null }] }, 2_000);
    expect(lc.keptCard(LINK, 1_000 + 5 * 60_000 - 1)).toEqual(CARD);
    expect(lc.keptCard(LINK, 1_000 + 5 * 60_000)).toBeUndefined();
  });
});

const BROWSE = "https://example.atlassian.net/browse/";
describe("tickets written without their address", () => {
  beforeEach(() => setSiteKeys({ ABC: BROWSE }));
  afterAll(() => setSiteKeys({}));
  test("a bare key gets the card, under the address the page builds", async () => {
    lc.linkPosted("lc-1", { cards: [{ url: ISSUE, card: CARD }] });
    expect((await lc.linked([item("Look at ABC-1.")], "lc-1", 0))[0]!.links).toEqual({ [ISSUE]: CARD });
  });
  test("a marker without an address gets it too; a key of an unknown project does not", async () => {
    lc.linkPosted("lc-1", { cards: [{ url: ISSUE, card: CARD }] });
    const out = await lc.linked([item(":ticket[jira ABC-1]"), item("XYZ-1", { id: "a2" })], "lc-1", 0);
    expect(out[0]!.links).toEqual({ [ISSUE]: CARD });
    expect(out[1]!.links).toBeUndefined();
  });
});

describe("an expired card", () => {
  const ago = (ms: number) => Date.now() - ms, DAY = 24 * 60 * 60_000;
  const sent = async () => (await lc.linked([item(ISSUE)], "lc-1", 0))[0]!.links?.[ISSUE];
  test("is still sent, marked old, also after a restart and after another card is kept", async () => {
    lc.linkPosted("lc-1", { cards: [{ url: ISSUE, card: CARD }] }, ago(DAY));
    expect(lc.keptCard(ISSUE)).toBeUndefined();
    lc.linksRestart(); lc.linkPosted("lc-1", { cards: [{ url: LINK, card: CARD }] });
    expect(await sent()).toEqual({ ...CARD, old: true });
  });
  test("is not sent after 30 days", async () => {
    lc.linkPosted("lc-1", { cards: [{ url: ISSUE, card: CARD }] }, ago(31 * DAY));
    expect(await sent()).toBeUndefined();
  });
  test("stays after a read that only failed, and goes when a reader says there is no such thing", async () => {
    lc.linkPosted("lc-1", { cards: [{ url: ISSUE, card: CARD }] }, ago(DAY));
    lc.linkPosted("lc-1", { cards: [{ url: ISSUE, card: null }] });
    expect(await sent()).toEqual({ ...CARD, old: true });
    lc.linksReset();
    lc.linkPosted("lc-1", { cards: [{ url: ISSUE, card: CARD }] }, ago(DAY));
    lc.linkPosted("lc-1", { cards: [{ url: ISSUE, card: false }] });
    expect(await sent()).toBeUndefined();
  });
});

describe("a ticket the service can read itself", () => {
  let reads = 0, delay = 0;
  const source = { id: "t-cards", provider: "jira", anchors: [], kinds: [], card: async () => { reads++; await Bun.sleep(delay); return CARD; } };
  beforeEach(() => { reads = 0; delay = 40; setSiteKeys({ ABC: BROWSE }); SOURCES.unshift(source); });
  afterEach(() => { SOURCES.splice(SOURCES.indexOf(source), 1); setSiteKeys({}); });
  test("with no kept card it is read and waited for, also when told not to wait", async () => {
    const out = await lc.linked([item("ABC-1"), item("ABC-1 again", { id: "a2" })], "lc-1", 0);
    expect(out.map((i) => i.links)).toEqual([{ [ISSUE]: CARD }, { [ISSUE]: CARD }]);
    expect(reads).toBe(1);
  });
  test("a slow read holds the items 600 ms at most, whatever the wait asked", async () => {
    delay = 2_000;
    const t0 = Date.now(), out = await lc.linked([item("ABC-1")], "lc-1");
    expect(out[0]!.links).toBeUndefined();
    expect(Date.now() - t0).toBeGreaterThanOrEqual(550); expect(Date.now() - t0).toBeLessThan(1_000);
  });
  test("an old card is sent at once, with no read here", async () => {
    lc.linkPosted("lc-1", { cards: [{ url: ISSUE, card: CARD }] }, Date.now() - 60 * 60_000);
    expect((await lc.linked([item("ABC-1")], "lc-1", 0))[0]!.links).toEqual({ [ISSUE]: { ...CARD, old: true } });
    expect(reads).toBe(0);
  });
});

describe("a reader's word that a thing is gone", () => {
  test("is kept for a minute", () => {
    lc.linkPosted("lc-1", { cards: [{ url: ISSUE, card: false }] }, 1_000);
    expect(lc.keptMissing(ISSUE, 1_000 + 59_999)).toBe(true);
    expect(lc.keptMissing(ISSUE, 1_000 + 60_000)).toBe(false);
  });
  test("is not undone by a later read that only failed", () => {
    lc.linkPosted("lc-1", { cards: [{ url: ISSUE, card: false }] }, 1_000);
    lc.linkPosted("lc-2", { cards: [{ url: ISSUE, card: null }] }, 2_000);
    expect(lc.keptMissing(ISSUE, 3_000)).toBe(true);
  });
  test("does not take a fresh card away", () => {
    lc.linkPosted("lc-1", { cards: [{ url: ISSUE, card: CARD }] }, 1_000);
    lc.linkPosted("lc-2", { cards: [{ url: ISSUE, card: false }] }, 2_000);
    expect(lc.keptCard(ISSUE, 3_000)).toEqual(CARD);
    expect(lc.keptMissing(ISSUE, 3_000)).toBe(false);
  });
});

describe("cards across a restart", () => {
  test("a kept card is still there after a restart, and is gone after its time", () => {
    const now = Date.now();
    lc.linkPosted("lc-1", { cards: [{ url: LINK, card: CARD }] }, now);
    lc.linksRestart();
    expect(lc.keptCard(LINK, now + 1_000)).toEqual(CARD);
    lc.linksRestart();
    expect(lc.keptCard(LINK, now + 5 * 60_000)).toBeUndefined();
    lc.linksRestart();
    expect(lc.keptCard(LINK, now + 1_000)).toBeUndefined(); // the read past its time deleted the row
  });
  test("a miss is kept too: the link is not asked again right after a restart", async () => {
    lc.linkPosted("lc-1", { cards: [{ url: LINK, card: null }] });
    lc.linksRestart();
    agent("lc-a"); await lc.linked([item(LINK)], "lc-a", 0);
    expect(await lc.linkCardFor(LINK, "lc-a", 30)).toBeNull(); expect(woke).toEqual([]);
  });
  test("a new read after a kept miss is waited for", async () => {
    lc.linkPosted("lc-1", { cards: [{ url: LINK, card: null }] });
    lc.linkPosted("lc-1", { pending: [LINK] });
    setTimeout(() => lc.linkPosted("lc-1", { cards: [{ url: LINK, card: CARD }] }), 60);
    expect((await lc.linked([item(LINK)], "lc-1", 2_000))[0]!.links).toEqual({ [LINK]: CARD });
  });
});

describe("a link the chat's agent cannot read", () => {
  test("another live agent with that server is asked, and its answer is the card", async () => {
    agent("lc-own", ["claude.ai Atlassian"]); agent("lc-gone", ["claude.ai Gmail"], false); agent("lc-other");
    await lc.linked([item(LINK)], "lc-own", 0);
    const asked = lc.linkCardFor(LINK, "lc-own", 2_000);
    await Bun.sleep(10);
    expect(woke).toEqual(["lc-other"]); expect(lc.linkReady("lc-other")).toBe(true);
    expect(lc.linkTake("lc-other")).toEqual([LINK]); expect(lc.linkTake("lc-other")).toBeNull();
    lc.linkPosted("lc-other", { cards: [{ url: LINK, card: CARD }] });
    expect(await asked).toEqual(CARD);
  });
  test("the chat's own agent is asked first; one question serves everyone who waits", async () => {
    agent("lc-other"); agent("lc-own");
    await lc.linked([item(LINK)], "lc-own", 0);
    const a = lc.linkCardFor(LINK, "lc-own", 2_000), b = lc.linkCardFor(LINK, "lc-own", 2_000);
    await Bun.sleep(10);
    expect(woke).toEqual(["lc-own"]);
    lc.linkPosted("lc-own", { cards: [{ url: LINK, card: CARD }] });
    expect([await a, await b]).toEqual([CARD, CARD]);
  });
  test("nobody can: no card at once; a silent agent: no card after the limit, and it is not asked again right away", async () => {
    await lc.linked([item(`${LINK} ${ISSUE}`)], "x", 0);
    expect(await lc.linkCardFor(LINK, "x", 2_000)).toBeNull(); expect(woke).toEqual([]);
    agent("lc-slow");
    expect(await lc.linkCardFor(LINK, "x", 50)).toBeNull();
    expect(await lc.linkCardFor(LINK, "x", 50)).toBeNull(); expect(woke).toEqual(["lc-slow"]);
    lc.setLinkCapable("lc-slow", "", false); expect(lc.linkReady("lc-slow")).toBe(false);
  });
  test("only a link that appears in a chat is ever asked about", async () => {
    useDatabase(new Database(":memory:")); st._reset(); rt.createAgent({ name: "lc-db", boss: "root", job: "t", by: "test", project: "/work/lc" });
    agent("lc-a");
    expect(await lc.linkCardFor(LINK, "lc-a", 30)).toBeNull(); expect(woke).toEqual([]);
    const a = rt.byName("lc-db")!; rt.enqueueMessage(rt.OWNER, a, `please look at ${LINK}`, "info", null);
    await lc.linkCardFor(LINK, "lc-a", 30); expect(woke).toContain("lc-a");
  });
});

describe("GET /agentnet/link", () => {
  const read = async () => ({ title: "Sign in", freshMs: 600_000 });
  const app = (auth?: string) => { const a = new Hono<Env>(); const api = new Hono<Env>(); if (auth) api.use("*", async (c, next) => { c.set("auth", auth as never); await next(); }); lm.linkRoutes(api, read); a.route("/api/v1", api); return a; };
  const get = async (url: string, auth?: string) => (await app(auth).request(`/api/v1/agentnet/link?url=${encodeURIComponent(url)}&agent=lc-1`)).json() as Promise<Record<string, unknown>>;
  test("the MCP card first; the page preview, kept only a minute, when there is none", async () => {
    await lc.linked([item(LINK)], "lc-1", 0);
    expect(await get(LINK)).toEqual({ title: "Sign in", freshMs: 45_000 });
    lc.linkPosted("lc-1", { cards: [{ url: LINK, card: CARD }] });
    const got = await get(LINK);
    expect(got).toEqual({ ...CARD, mcp: true, freshMs: got.freshMs }); expect(got.freshMs).toBeGreaterThan(290_000);
    expect(await get("https://example.com/page")).toEqual({ title: "Sign in", freshMs: 600_000 });
  });
  test("an agent's token gets the page preview only: a card holds what one session's sign-in can see", async () => {
    lc.linkPosted("lc-1", { cards: [{ url: LINK, card: CARD }] });
    expect((await get(LINK, "agent")).mcp).toBeUndefined();
  });
});

describe("the plugin's endpoints and the chat feed", () => {
  const api = new Hono<Env>(); api.use("*", tracing); rt.agentnetRoutes(api);
  oc.ownerChatRoutes(api, { tmux: { run: () => ({ code: 1, out: "" }) }, sleep: async () => {}, tickMs: 20 }); lm.linkRoutes(api, async () => ({}));
  let token = "";
  beforeEach(() => { useDatabase(new Database(":memory:")); st._reset(); token = rt.createAgent({ name: "lc-1", boss: "root", job: "t", by: "test", project: "/work/lc-proj" }).token; lc.setLinkWaker(routesWaker); });
  const call = (path: string, body?: unknown, t = token) => api.request(path, { method: body === undefined ? "GET" : "POST", headers: { authorization: `Bearer ${t}`, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

  test("POST /links needs an agent token", async () => {
    expect((await call("/agentnet/links", { servers: [] }, "nope")).status).toBe(401);
    expect((await call("/agentnet/links", { servers: [] })).status).toBe(204);
  });
  test("a waiting poll answers at once with a lookup for a plugin that said it can", async () => {
    await call("/agentnet/hello", { session: "s", pid: 1, version: "2.1.333", caps: ["links"] });
    await call("/agentnet/links", { servers: ["claude.ai Gmail"] });
    const poll = call("/agentnet/poll?wait=5"); await Bun.sleep(20);
    await lc.linked([item(LINK)], "elsewhere", 0);
    const t0 = Date.now(), asked = lc.linkCardFor(LINK, "elsewhere", 2_000);
    expect((await (await poll).json() as { lookup: string[] }).lookup).toEqual([LINK]);
    expect(Date.now() - t0).toBeLessThan(1_500);
    await call("/agentnet/links", { cards: [{ url: LINK, card: CARD }] });
    expect(await asked).toEqual(CARD);
  });
  test("the feed's items carry the cards, for the owner's page and not for an agent's token", async () => {
    const pd = projectDir("/work/lc-proj"); mkdirSync(pd, { recursive: true });
    const f = join(pd, "sess-l.jsonl"), row = (uuid: string, text: string) => JSON.stringify({ type: "assistant", uuid, timestamp: new Date().toISOString(), message: { content: [{ type: "text", text }] } }) + "\n";
    writeFileSync(f, row("l1", `first ${LINK}`));
    const a = st.live().find((x) => x.name === "lc-1")!;
    st.emit({ agent: a.id, type: "AgentConnected", data: { session: "sess-l", pid: 1 }, source: "mod", ts: Date.now() }); st.flush();
    await call("/agentnet/links", { cards: [{ url: LINK, card: CARD }] });
    const res = await api.request("/agentnet/agents/lc-1/feed"), reader = res.body!.getReader(), dec = new TextDecoder(); let buf = "";
    const until = async (re: RegExp) => { const end = Date.now() + 3000; while (!re.test(buf) && Date.now() < end) { const { value, done } = await reader.read(); if (done) break; buf += dec.decode(value); } return re.test(buf); };
    expect(await until(/event: reset\ndata: .*"links":\{.*"title":"Plan"/)).toBe(true);
    await call("/agentnet/links", { pending: [ISSUE] });
    appendFileSync(f, row("l2", `then ${ISSUE}`));
    setTimeout(() => void call("/agentnet/links", { cards: [{ url: ISSUE, card: { title: "Fix it" } }] }), 80);
    expect(await until(/event: items\ndata: .*then .*"title":"Fix it"/)).toBe(true);
    await reader.cancel();
    const hist = await (await api.request("/agentnet/agents/lc-1/history?before=l2:0")).json() as { items: { links?: unknown }[] };
    expect(hist.items[0]!.links).toBeDefined();
  });
});

test("the secret filter keeps the thread of a Gmail address whose account it hides", () => {
  expect(redactText("https://mail.google.com/mail/?authuser=a@example.com#all/thread-f:1782000000000000001"))
    .toBe("https://mail.google.com/mail/?authuser=•••#all/thread-f:1782000000000000001");
  expect(redactText("https://example.com/cb?x=1#access_token=abcdef123456&y=2")).toBe("https://example.com/cb?x=1#access_token=•••&y=2");
});

describe("a Jira site is learned from the pages chats show (G884)", () => {
  const FAM = "https://fam.atlassian.net/browse/FAM-1";
  test("a ticket page teaches its project; sites answers it with no host; a restart keeps it", async () => {
    setSiteKeys({});
    expect((await lc.linkSites()).keys.FAM).toBeUndefined();
    lc.sawLink(FAM);
    expect(lc.lastSites()!.keys.FAM).toBe("https://fam.atlassian.net/browse/");
    expect((await lc.linkSites()).keys.FAM).toBe("https://fam.atlassian.net/browse/");
    // a restart forgets memory, not the table
    const { linksRestart } = lc;
    linksRestart(); setSiteKeys({});
    expect((await lc.linkSites()).keys.FAM).toBe("https://fam.atlassian.net/browse/");
    // a page that is no ticket's own page teaches nothing
    lc.sawLink("https://fam.atlassian.net/browse/FAM-1?x=1"); lc.sawLink("https://example.com/browse/ZED-9");
    expect(Object.keys((await lc.linkSites()).keys)).toEqual(["FAM"]);
  });
  test("a link in a feed item teaches too", async () => {
    setSiteKeys({});
    await lc.linked([item(`see ${FAM}`)], "a");
    expect((await lc.linkSites()).keys.FAM).toBe("https://fam.atlassian.net/browse/");
  });
});

describe("misses are logged", () => {
  test("a plugin's reason lands in the service log, redacted, and a link nobody can read says which servers exist", async () => {
    const lines: string[] = [], was = lc.setMissSink((l) => lines.push(l));
    try {
      lc.linkPosted("lc-m", { misses: [{ url: ISSUE, why: ["claude.ai Atlassian getJiraIssue: Forbidden token=abcdef123456"] }] });
      expect(lines[0]).toContain(`no card for ${ISSUE} (agent lc-m): claude.ai Atlassian getJiraIssue: Forbidden`);
      expect(lines[0]).not.toContain("abcdef123456");
      expect(lc.linkMisses().length).toBe(1);
      agent("lc-1");
      await lc.linked([item(ISSUE)], "lc-1", 0);
      expect(await lc.linkCardFor(ISSUE, "lc-1", 10)).toBeNull();
      expect(lines.at(-1)).toContain("no live agent has a jira server");
    } finally { lc.setMissSink(was); }
  });
});
