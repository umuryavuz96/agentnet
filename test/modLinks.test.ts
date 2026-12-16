// The plugin fills link chips from the session's own MCP servers, beside the turn: never awaited, never said to the model.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tokenFile = join(mkdtempSync(join(tmpdir(), "sd-modlinks-")), "a.token"); writeFileSync(tokenFile, "tok");
const THREAD = "18c2f0a1b2c3d4e5", LINK = `https://mail.google.com/mail/u/0/#inbox/${THREAD}`;
const answer = (o: unknown) => ({ content: [{ type: "text", text: JSON.stringify(o) }], isError: false });
const settle = () => Bun.sleep(20);
type H = (...a: unknown[]) => unknown;
interface Opts { connected?: string[]; off?: string[]; seen?: string[]; call?: (server: string, tool: string, args: Record<string, unknown>) => Promise<unknown>; poll?: unknown[]; noPlan?: boolean }
let n = 0;
async function host(o: Opts = {}) {
  const { register } = await import(`../plugin/claude/hooks/register.ts?links=${++n}`);
  const handlers: Record<string, H[]> = {}, posts: Record<string, any>[] = [], mcp: [string, string, unknown][] = [], paths: string[] = [], pictures: unknown[] = [], appended: unknown[] = [], timers: { ms: number; f: () => void }[] = [];
  const connected = o.connected ?? ["claude.ai Gmail"], state: Record<string, unknown> = { mcpOff: o.off ?? [], mcpSeen: o.seen ?? [] }, polls = [...(o.poll ?? [])];
  register((name: string, ...rest: unknown[]) => { (handlers[name] ??= []).push(rest.at(-1) as H); });
  const $ = {
    env: { get: async (k: string) => (k === "AGENTNET_TOKEN_FILE" ? tokenFile : null) }, fs: { read: async () => "tok" },
    session: { id: async () => "sid", model: async () => "m", version: async () => ({ version: "2.1.333" }), append: async (a: unknown) => { appended.push(a); }, usage: async () => null },
    process: { run: async () => ({ stdout: "4242\n" }) }, prompt: { submit: async () => ({}) }, ui: { status: () => {}, log: () => {}, invalidate: () => {} }, tool: { register: async () => {} },
    state: { get: async (a: { key: string }) => ({ value: state[a.key] }), set: async (a: { key: string }, v: unknown) => { state[a.key] = v; } },
    mcp: {
      connect: async (server: string) => (connected.includes(server) ? { isConnected: true, server } : { isConnected: false, reason: "unlisted", message: "" }),
      call: async (server: string, tool: string, args: Record<string, unknown>) => { mcp.push([server, tool, args]); return o.call ? o.call(server, tool, args) : answer({ messages: [{ subject: "Plan", sender: "sam@example.com" }] }); },
    },
    clock: { after: (ms: number, f: () => void) => { if (ms === 0) queueMicrotask(f); else timers.push({ ms, f }); }, sleep: async () => { await Bun.sleep(1); } },
    http: { fetch: async (url: string, init?: { body?: string }) => {
      const path = url.replace(/^.*\/agentnet/, "").split("?")[0]!;
      paths.push(path);
      if (path === "/links") posts.push(JSON.parse(init!.body!));
      if (path === "/tool-image") pictures.push(JSON.parse(init!.body!));
      if (path === "/gate") return { ok: true, status: 200, text: JSON.stringify(o.noPlan ? { allow: false, reason: "no plan yet" } : { allow: true }) };
      if (path === "/poll") { const next = polls.shift(); return next ? { ok: true, status: 200, text: JSON.stringify(next) } : { ok: false, status: 401, text: "{}" }; }
      return { ok: true, status: 200, text: "{}" };
    } },
  };
  const run = (ms: number) => { for (const t of timers.splice(0).filter((t) => (t.ms === ms ? true : (timers.push(t), false)))) t.f(); };
  await (handlers["session.start"]![0]!)($, {}, async (x: unknown) => x);
  await settle();
  /** A reply streamed as these chunks, through the mod's turn.step; resolves with what came out. */
  async function reply(chunks: Record<string, unknown>[], e: Record<string, unknown> = {}) {
    const out: unknown[] = [];
    const stream = (handlers["turn.step"]![0]!)($, { turnId: "t1", index: 0, ...e }, async function* () { yield* chunks; return { answer: "done" }; }) as AsyncGenerator<unknown, unknown>;
    for (;;) { const r = await stream.next(); if (r.done) return { out, value: r.value }; out.push(r.value); }
  }
  /** A tool call through the mod's hook; `by`: whose `$` call raised it ("engine": the model's own). */
  const toolCall = (e: Record<string, unknown>, result: unknown, by = "engine") => (handlers["tool.call"]!.at(-1)!)($, e, Object.assign(async () => ({ result }), { origin: { plugin: by, tier: "user" } }));
  return { reply, toolCall, paths, posts, pictures, mcp, appended, timers, run, cards: () => posts.flatMap((p) => p.cards ?? []) };
}
const textChunks = (...pieces: string[]) => [...pieces.map((text) => ({ kind: "text", index: 0, text })), { kind: "stop", stopReason: "end_turn", usage: null }];
const CARD = { title: "Plan", owner: "sam@example.com" };

describe("a link in the reply", () => {
  test("is looked up with the server's read tool while the reply streams: first said as pending, then as a card", async () => {
    const h = await host();
    const chunks = textChunks("The mail: https://mail.google.com/mail/u/0/#inbox/18c2", "f0a1b2c3d4e5 ", "and that is all.");
    const r = await h.reply(chunks); await settle();
    expect(r.out).toEqual(chunks); expect(r.value).toEqual({ answer: "done" }); // the reply is untouched
    expect(h.mcp).toEqual([["claude.ai Gmail", "get_thread", { threadId: THREAD, messageFormat: "MINIMAL" }]]);
    expect(h.posts.filter((p) => p.pending || p.cards)).toEqual([{ pending: [LINK] }, { cards: [{ url: LINK, card: CARD }] }]);
  });
  test("at the very end of the reply it is looked up too, and the session gets no new row", async () => {
    const h = await host(), before = h.appended.length;
    await h.reply(textChunks("See ", LINK)); await settle();
    expect(h.cards()).toEqual([{ url: LINK, card: CARD }]);
    expect(h.appended.length).toBe(before);
  });
  test("the reply never waits: it ends while the server is silent, and after 3 s the lookup is given up", async () => {
    const h = await host({ call: () => new Promise(() => {}) });
    const r = await h.reply(textChunks(LINK)); await settle();
    expect(r.value).toEqual({ answer: "done" });
    expect(h.cards()).toEqual([]);
    h.run(3_000); await settle();
    expect(h.cards()).toEqual([{ url: LINK, card: null }]);
  });
  test("the same item again within five minutes is not read twice", async () => {
    const h = await host();
    await h.reply(textChunks(LINK + " ")); await settle();
    const other = `https://mail.google.com/mail/u/1/#all/${THREAD}`;
    await h.reply(textChunks(other + " ")); await settle();
    expect(h.mcp.length).toBe(1);
    expect(h.cards().at(-1)).toEqual({ url: other, card: CARD });
  });
  test("no server of its kind, one the owner switched off, a subagent's reply or an unknown link: nothing is called", async () => {
    for (const [o, e, text] of [[{ connected: [] }, {}, LINK], [{ off: ["claude.ai Gmail"] }, {}, LINK], [{}, { agentId: "sub" }, LINK], [{}, {}, "https://example.com/page"]] as const) {
      const h = await host(o as Opts);
      await h.reply(textChunks(text + " "), e); await settle();
      expect(h.mcp).toEqual([]);
      expect(h.posts.filter((p) => p.pending || p.cards)).toEqual([]);
    }
  });
  test("a server that fails or throws gives no card", async () => {
    const h = await host({ call: async () => { throw new Error("down"); } });
    await h.reply(textChunks(LINK + " ")); await settle();
    expect(h.cards()).toEqual([{ url: LINK, card: null }]);
  });
  test("a server the session met is found by its name and called with the tool the README lists", async () => {
    const h = await host({ connected: ["github"], seen: ["github"], call: async () => answer({ title: "Add x", state: "open" }) });
    await h.reply(textChunks("https://github.com/acme/app/pull/1 ")); await settle();
    expect(h.mcp.map((c) => [c[0], c[1]])).toEqual([["github", "pull_request_read"]]);
    expect(h.cards()).toEqual([{ url: "https://github.com/acme/app/pull/1", card: { title: "Add x", status: "Open" } }]);
  });
});

describe("the mod's own tool hook", () => {
  const call = { tool: "mcp__claude_ai_Gmail__get_thread", tool_use_id: "own", threadId: THREAD };
  test("lets the mod's own read through: no plan gate and no step on the card, while the model's call is still gated", async () => {
    const h = await host({ noPlan: true }), before = h.paths.length;
    expect(await h.toolCall(call, [], "agentnet")).toEqual({ result: [] });
    await settle();
    expect(h.paths.slice(before)).toEqual([]);
    expect(await h.toolCall(call, [])).toEqual({ deny: "no plan yet" });
  });
});

describe("a picture link an MCP tool returns", () => {
  const url = "https://www.figma.com/api/mcp/asset/0000-fixture.png", result = [{ type: "text", text: JSON.stringify({ image_url: url, format: "png" }) }];
  test("goes to the service as the result arrives, and the result is untouched", async () => {
    const h = await host();
    expect(await h.toolCall({ tool: "mcp__claude_ai_Figma__get_screenshot", tool_use_id: "toolu_9" }, result)).toEqual({ result }); await settle();
    expect(h.pictures).toEqual([{ tool_use_id: "toolu_9", tool: "mcp__claude_ai_Figma__get_screenshot", url }]);
  });
  test("nothing is sent for a built-in tool, a sub-agent's call or a result without a picture", async () => {
    const h = await host();
    await h.toolCall({ tool: "Bash", tool_use_id: "b", command: "cat x" }, result);
    await h.toolCall({ tool: "mcp__figma__get_screenshot", tool_use_id: "s", agentId: "sub" }, result);
    await h.toolCall({ tool: "mcp__figma__get_metadata", tool_use_id: "m" }, [{ type: "text", text: "{}" }]);
    await settle();
    expect(h.pictures).toEqual([]);
  });
});

describe("the agent's own read is reused", () => {
  test("its get_thread answer fills the chip with no second call", async () => {
    const h = await host();
    await h.toolCall({ tool: "mcp__claude_ai_Gmail__get_thread", tool_use_id: "u1", threadId: THREAD }, [{ type: "text", text: JSON.stringify({ messages: [{ subject: "Mine" }] }) }]);
    expect(h.posts.filter((p) => p.cards)).toEqual([]); // nothing goes out until the link is in a reply
    await h.reply(textChunks(LINK + " ")); await settle();
    expect(h.mcp).toEqual([]);
    expect(h.cards()).toEqual([{ url: LINK, card: { title: "Mine" } }]);
  });
});

describe("what the service is told and asks", () => {
  test("a while after the start the connected link servers are said, once while nothing changes", async () => {
    const h = await host();
    h.run(3_000); await settle(); h.run(20_000); await settle();
    expect(h.posts.filter((p) => p.servers)).toEqual([{ servers: ["claude.ai Gmail"] }]);
  });
  test("a lookup asked on the poll is done and answered, also when this session cannot do it", async () => {
    const h = await host({ poll: [{ messages: [], lookup: [LINK, "https://linear.app/acme/issue/ENG-1/x"] }] });
    h.run(1_500); await Bun.sleep(40);
    expect(h.mcp.map((c) => c[1])).toEqual(["get_thread"]);
    expect(h.cards()).toContainEqual({ url: LINK, card: CARD });
    expect(h.cards()).toContainEqual({ url: "https://linear.app/acme/issue/ENG-1/x", card: null });
  });
});

describe("a Jira link: the real Atlassian server's spellings", () => {
  const JIRA = "https://example.atlassian.net/browse/ABC-12", SITE = "example.atlassian.net", UUID = "0b1c2d3e-aaaa-bbbb-cccc-1234567890ab";
  const issue = { key: "ABC-12", fields: { summary: "Fix it", status: { name: "In Progress" }, assignee: { displayName: "Sam Doe" } } };
  const bad = (text: string) => ({ content: [{ type: "text", text }], isError: true });
  test("a server that wants the site as a URL gets it second", async () => {
    const h = await host({ connected: ["claude.ai Atlassian"], call: async (_s, tool, a) => (a.cloudId === `https://${SITE}` ? answer(issue) : bad("Invalid cloudId")) });
    await h.reply(textChunks(JIRA)); await settle();
    expect(h.mcp.map((m) => (m[2] as any).cloudId)).toEqual([SITE, `https://${SITE}`]);
    expect(h.cards()).toEqual([{ url: JIRA, card: { title: "Fix it", status: "In Progress", owner: "Sam Doe" } }]);
  });
  test("a server that wants the id: asked for its sites, then read with the id of the matching one", async () => {
    const h = await host({ connected: ["claude.ai Atlassian"], call: async (_s, tool, a) => tool === "getAccessibleAtlassianResources" ? answer([{ id: "other", url: "https://x.atlassian.net" }, { id: UUID, url: `https://${SITE}`, name: "T" }]) : a.cloudId === UUID ? answer(issue) : bad("Invalid cloudId") });
    await h.reply(textChunks(JIRA)); await settle();
    expect(h.mcp.map((m) => m[1])).toEqual(["getJiraIssue", "getJiraIssue", "getAccessibleAtlassianResources", "getJiraIssue"]);
    expect(h.cards()[0].card.title).toBe("Fix it");
  });
  test("a miss says why: the error text of every try goes to the service", async () => {
    const h = await host({ connected: ["claude.ai Atlassian"], call: async () => bad("Forbidden: scope read:jira:agent-interface missing") });
    await h.reply(textChunks(JIRA)); await settle();
    const miss = h.posts.find((p) => p.misses)!.misses[0];
    expect(miss.url).toBe(JIRA);
    expect(miss.why.join("\n")).toContain("Forbidden: scope read:jira:agent-interface missing");
    expect(miss.why.join("\n")).toContain("getJiraIssue(cloudId=example.atlassian.net)");
    expect(h.cards()).toEqual([{ url: JIRA, card: null }]);
  });
  test("an answer with no summary is told by its keys", async () => {
    const h = await host({ connected: ["claude.ai Atlassian"], call: async () => answer({ unexpected: 1, other: 2 }) });
    await h.reply(textChunks(JIRA)); await settle();
    expect(h.posts.find((p) => p.misses)!.misses[0].why.join("\n")).toContain("keys unexpected,other");
  });
});

describe("a ticket the tracker does not have", () => {
  const ISSUE = "https://example.atlassian.net/browse/ABC-404";
  const failed = (text: string) => ({ content: [{ type: "text", text }], isError: true });
  const read = async (call: () => Promise<unknown>) => {
    const h = await host({ connected: ["claude.ai Atlassian"], seen: ["claude.ai Atlassian"], call });
    await h.reply(textChunks(ISSUE + " ")); await settle();
    return h;
  };
  const GONE = '{"error":true,"message":"Issue does not exist or you do not have permission to see it."}';
  test("is said as gone, and kept so: the next link is not read again", async () => {
    const h = await read(async () => failed(GONE));
    expect(h.cards()).toEqual([{ url: ISSUE, card: false }]);
    const n = h.mcp.length;
    await h.reply(textChunks(ISSUE + "?x=1 ")); await settle();
    expect(h.mcp.length).toBe(n);
    expect(h.cards().at(-1)).toEqual({ url: ISSUE + "?x=1", card: false });
  });
  test("a thrown error with that text says gone too", async () => {
    const h = await read(async () => { throw new Error("Issue does not exist"); });
    expect(h.cards()).toEqual([{ url: ISSUE, card: false }]);
  });
  test("any other failure is only no card", async () => {
    const h = await read(async () => failed("Forbidden"));
    expect(h.cards()).toEqual([{ url: ISSUE, card: null }]);
  });
});
