// A self-hosted tracker: the service registers its host from settings, reads a card with its own key, and names the key
// prefixes that make bare keys links. All hosts here are examples; fetch is faked.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "sd-plane-"));
process.env.AGENTNET_HOME ??= dir;
const envFile = join(dir, "tracker.env");
writeFileSync(envFile, "PLANE_URL=https://plane.example.com/\nPLANE_WORKSPACE=acme\nPLANE_API_KEY=example-key-1\nOTHER=x\n");
const was = process.env.AGENTNET_PLANE_ENV;
process.env.AGENTNET_PLANE_ENV = envFile;

const { itemOf } = await import("../../../plugin/shared/links");
const { parseLink, setSiteHosts, setSiteKeys } = await import("../../../plugin/shared/providers");
await import("../routes"); // first of the net modules, as the other tests do: no import cycle
const lc = await import("../linkCards");
const oc = await import("../ownerChat");
const st = await import("../store");
const { Database } = await import("bun:sqlite");
const { useDatabase } = await import("../../core/db");
const { Hono } = await import("hono");
const { linkRoutes } = await import("../linkMeta");
/** What the page gets for an address (GET /agentnet/link); the page preview reads nothing. */
const api = new Hono<any>();
linkRoutes(api, async () => ({}));
const answer = async (url: string) => (await api.request(`/agentnet/link?url=${encodeURIComponent(url)}`)).json();

const LINK = "https://plane.example.com/acme/browse/ABC-7";
const asked: { url: string; key: string | null }[] = [];
const answers: Record<string, unknown> = {
  "issues/ABC-7/": { id: "i1", project: "p1", name: "Ship the card", priority: "high", state: "s2", assignees: ["u1"] },
  "projects/p1/states/": { results: [{ id: "s1", name: "Todo" }, { id: "s2", name: "In Progress" }] },
  "members/": [{ id: "u1", first_name: "Sam", last_name: "Doe", display_name: "sam", email: "sam@example.com" }, { id: "u2", first_name: "", last_name: "", display_name: "robo" }],
  "projects/p1/issues/i1/comments/": { results: [
    { created_at: "2026-01-01T10:00:00Z", actor: "u1", comment_html: "<p>old</p>" },
    { created_at: "2026-01-03T10:00:00Z", actor: "u2", comment_html: "<p>Built &amp; <b>tested</b>.</p><p>" + "word ".repeat(80) + "</p>" },
    { created_at: "2026-01-04T10:00:00Z", actor: "u1", comment_html: "<p><img src=x></p>" },
  ] },
  "projects/": { results: [{ identifier: "ABC" }, { identifier: "WEB" }] },
};
const real = globalThis.fetch;
globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
  const url = new URL(String(input)), path = url.pathname.replace("/api/v1/workspaces/acme/", "");
  asked.push({ url: String(input), key: new Headers(init?.headers).get("X-API-Key") });
  if (path === "issues/ABC-500/") return new Response("no", { status: 500 });
  return path in answers ? Response.json(answers[path]) : new Response("no", { status: 404 });
}) as typeof fetch;
// the sites this file read live in module memory: later files of the same run must not see them
afterAll(() => { lc.linksReset(); setSiteHosts([]); setSiteKeys({}); globalThis.fetch = real; if (was === undefined) delete process.env.AGENTNET_PLANE_ENV; else process.env.AGENTNET_PLANE_ENV = was; });
beforeEach(() => { lc.linksReset(); asked.length = 0; });

describe("a self-hosted tracker", () => {
  test("before the settings name it, its address is a plain link", () => {
    expect(parseLink("https://other.example.com/acme/browse/ABC-7").provider).toBeNull();
  });
  test("the host of the settings file reads as a ticket, and only there", async () => {
    await lc.linkSites();
    expect(parseLink(LINK).parsed).toMatchObject({ kind: "ticket", id: "ABC-7" });
    expect(itemOf(LINK)?.key).toBe("plane:plane.example.com/acme/ABC-7");
  });
  test("the page learns the hosts and where each project's keys live, never the key", async () => {
    const sites = await lc.linkSites();
    expect(sites).toEqual({ hosts: [{ provider: "plane", host: "plane.example.com" }], keys: { ABC: "https://plane.example.com/acme/browse/", WEB: "https://plane.example.com/acme/browse/" } });
    expect(JSON.stringify(sites)).not.toContain("example-key-1");
  });
  test("a ticket resolves to title, state, priority, assignee and last comment, with no agent", async () => {
    await lc.linkSites(); asked.length = 0;
    const card = await lc.linkCardFor(LINK);
    expect(card).toMatchObject({ title: "Ship the card", status: "In Progress", priority: "High", owner: "Sam Doe", commentBy: "robo" });
    expect(card!.comment!.startsWith("Built & tested. word word")).toBe(true);
    expect(card!.comment!.length).toBeLessThanOrEqual(200);
    expect(card!.comment!.endsWith("…")).toBe(true);
    expect(asked.every((a) => a.key === "example-key-1" && a.url.startsWith("https://plane.example.com/api/v1/workspaces/acme/"))).toBe(true);
    expect(process.env.PLANE_API_KEY).not.toBe("example-key-1");
    const n = asked.length;
    expect(await lc.linkCardFor(LINK)).toEqual(card); // kept: no second read
    expect(asked.length).toBe(n);
  });
  test("a ticket of another workspace or a missing one has no card", async () => {
    await lc.linkSites(); asked.length = 0;
    expect(await lc.linkCardFor("https://plane.example.com/other/browse/ABC-7")).toBeNull();
    expect(asked).toEqual([]);
    expect(await lc.linkCardFor("https://plane.example.com/acme/browse/ABC-404")).toBeNull();
  });
  test("a ticket the tracker does not have is answered as missing, also after a restart", async () => {
    await lc.linkSites();
    const gone = "https://plane.example.com/acme/browse/ABC-404";
    expect(await answer(gone)).toMatchObject({ missing: true });
    lc.linksRestart(); await lc.linkSites(); asked.length = 0;
    expect(await answer(gone)).toMatchObject({ missing: true });
    expect(asked.filter((a) => a.url.includes("issues/"))).toEqual([]);
  });
  test("any other failure is not 'missing'", async () => {
    await lc.linkSites();
    expect((await answer("https://plane.example.com/acme/browse/ABC-500")).missing).toBeUndefined();
    expect((await answer("https://plane.example.com/other/browse/ABC-7")).missing).toBeUndefined();
  });
});

describe("the sites a page needs are answered from the last good read", () => {
  const KEYS = { ABC: "https://plane.example.com/acme/browse/", WEB: "https://plane.example.com/acme/browse/" };
  const listed = () => asked.filter((a) => a.url.includes("/projects/?")).length;
  test("a fresh answer asks the tracker nothing; an old one is returned at once and read again behind", async () => {
    await lc.linkSites(1_000);
    expect(listed()).toBe(1);
    await lc.linkSites(2_000);
    expect(listed()).toBe(1);
    expect((await lc.linkSites(1_000 + 6 * 60_000)).keys).toEqual(KEYS);
    expect(listed()).toBe(2);
  });
  test("a failed read keeps the keys of the last good one", async () => {
    await lc.linkSites(1_000);
    const was = answers["projects/"];
    delete answers["projects/"];
    try {
      await lc.linkSites(1_000 + 6 * 60_000); await Bun.sleep(5);
      expect((await lc.linkSites(1_000 + 6 * 60_000 + 1)).keys).toEqual(KEYS);
    } finally { answers["projects/"] = was; }
  });
  test("a change of the settings is read at once", async () => {
    await lc.linkSites();
    writeFileSync(envFile, "PLANE_URL=https://tracker.example.org\nPLANE_WORKSPACE=acme\nPLANE_API_KEY=example-key-1\n");
    try { expect((await lc.linkSites()).hosts).toEqual([{ provider: "plane", host: "tracker.example.org" }]); }
    finally { writeFileSync(envFile, "PLANE_URL=https://plane.example.com/\nPLANE_WORKSPACE=acme\nPLANE_API_KEY=example-key-1\n"); }
  });
  test("a page's feed says the sites before its reset and asks the tracker nothing; an agent's token gets none", async () => {
    useDatabase(new Database(":memory:")); st._reset(); // another test file may leave a store of its own
    await lc.linkSites(); asked.length = 0;
    const read = async (auth: "panel" | "agent") => {
      const said: [string, unknown][] = [];
      let done = false;
      await oc.runFeed("no-such-agent", auth as never, { write: async (event, data) => { said.push([event, data]); done ||= event === "reset"; }, aborted: () => done, onAbort: () => {} }, { tmux: (() => ({ ok: false, out: "" })) as never, sleep: (ms) => Bun.sleep(ms), tickMs: 5 });
      return said.filter(([e]) => e === "sites" || e === "reset");
    };
    const page = await read("panel");
    expect(page.map(([e]) => e)).toEqual(["sites", "reset"]);
    expect(page[0]![1]).toEqual({ hosts: [{ provider: "plane", host: "plane.example.com" }], keys: KEYS });
    expect((await read("agent")).map(([e]) => e)).toEqual(["reset"]);
    expect(asked).toEqual([]);
  });
});
