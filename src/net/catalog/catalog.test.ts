// G941: the public catalog. agentnet reads one list per kind from one address, keeps a copy, keeps only known fields of the right form,
// serves it with its logos, and a connection keeps its own copy of the service: a later change in the list never moves it.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import type { Env } from "../../core/http";
import { LOOP, rootToken } from "../../../test/helpers";

const { Database } = await import("bun:sqlite");
(await import("../../core/db")).useDatabase(new Database(":memory:")); (await import("../store"))._reset();
const { ROOT } = await import("../../core/config");
const { buildApp, makeFetch } = await import("../../server");
const { createAgent, agentByToken } = await import("../routes");
const { tracing } = await import("../../core/http");
const { gatewayRoute } = await import("../connections/gateway");
const { netGet } = await import("../linkMeta");
const s = await import("../connections/store");
const cat = await import("./catalog");

// --- the made-up catalog: a folder served over plain http on this machine
const files: Record<string, string | Uint8Array<ArrayBuffer>> = {};
let down = false, served: string[] = [];
const host = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch(q) {
  const path = new URL(q.url).pathname.slice(1); served.push(path);
  if (down) return new Response("no", { status: 503 });
  return path in files ? new Response(files[path]) : new Response("not found", { status: 404 });
} });
// --- a made-up MCP server that needs no sign-in
const heard: { auth: string | null; body: string }[] = [];
const mcp = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(q) {
  const body = await q.text(); heard.push({ auth: q.headers.get("authorization"), body });
  const m = body ? JSON.parse(body) : null;
  if (!m || m.id === undefined) return new Response(null, { status: q.method === "DELETE" ? 200 : 202 });
  if (m.method === "initialize") return Response.json({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "open", version: "1" } } });
  if (m.method === "tools/list") return Response.json({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "look", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }, { name: "write", inputSchema: { type: "object" } }] } });
  if (m.method === "tools/call") return Response.json({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: `did ${m.params?.name}` }] } });
  return Response.json({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "no" } });
} });
const OPEN = `http://127.0.0.1:${mcp.port}/mcp`;

const card = (id: string, more: Record<string, unknown> = {}) => ({ id, label: id[0]!.toUpperCase() + id.slice(1), about: `The ${id} service`, category: "dev", maker: `${id}.example`, home: `https://${id}.example/docs`, url: `https://mcp.${id}.example/mcp`, auth: "oauth", words: ["work"], logo: false, checked: "2026-12-12", ...more });
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M2 2h20v20H2z"/></svg>`;
/** A PNG head: the signature and an IHDR chunk of w x h, then `extra` bytes. */
const png = (w: number, h: number, extra = 0) => {
  const b = new Uint8Array(33 + extra), v = new DataView(b.buffer);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  v.setUint32(16, w); v.setUint32(20, h); b.set([8, 6, 0, 0, 0], 24);
  return b;
};
const TEXT = "# Reviewer\nYou read code and say what is wrong.\n";
const sha = (t: string) => createHash("sha256").update(t).digest("hex");
function publish(servers: unknown[], identities: unknown[] = []) {
  files["services.json"] = JSON.stringify({ version: 1, updated: "2026-12-12", categories: [{ id: "dev", label: "Development", icon: "code" }, { id: 7 }, { id: "data", label: "Data", extra: 1, icon: "<svg onload=x>" }], servers });
  files["identities.json"] = JSON.stringify({ version: 1, updated: "2026-12-12", categories: [{ id: "review", label: "Review" }], identities });
}
const REVIEWER = { id: "reviewer", label: "Reviewer", about: "Reads code and says what is wrong", category: "review", words: ["code"], sha256: sha(TEXT), license: "MIT", source: "https://github.com/a/b/blob/0123abc/reviewer.md", author: "a/b", checked: "2026-12-12" };

const agents = mkdtempSync(join(tmpdir(), "an-cat-")), brains = join(agents, "brains"), f = makeFetch(buildApp());
let root = "";
const call = async (method: string, path: string, body?: unknown) => {
  const r = await f(new Request(`http://x${path}`, { method, headers: { "content-type": "application/json", authorization: `Bearer ${root}` }, body: body === undefined ? undefined : JSON.stringify(body) }), LOOP);
  const text = await r.text();
  return { status: r.status, json: text.startsWith("{") ? JSON.parse(text) : null, text, headers: r.headers };
};
const C = "/v1/panel/catalog", P = "/v1/panel/connections";

beforeAll(async () => {
  root = await rootToken();
  process.env.AGENTNET_CATALOG_URL = `http://127.0.0.1:${host.port}/`;
  // the tests' own net: plain http on this machine is allowed here, and nowhere else
  cat.useCatalogNet({ get: netGet(undefined, () => true), rule: () => null, base: () => null });
  mkdirSync(join(agents, "library"), { recursive: true }); mkdirSync(brains, { recursive: true });
  process.env.AGENTNET_BRAINS_DIR = brains;
});
beforeEach(() => {
  process.env.AGENTNET_AGENTS_DIR = agents; cat.useCatalogNet({ get: netGet(undefined, () => true), rule: () => null, base: () => null });
  writeFileSync(join(agents, "library", "servers.json"), JSON.stringify({ mine: { type: "http", url: "https://mine.example/mcp", label: "Mine" } }));
  for (const d of [s.connectionsDir(), join(ROOT, "catalog")]) rmSync(d, { recursive: true, force: true });
  for (const k of Object.keys(files)) delete files[k];
  down = false; served = []; heard.length = 0; cat._resetCatalog();
});
// the next test file in the same run reads the same home: it finds no list of ours there
afterAll(() => { keyed.stop(true); host.stop(true); mcp.stop(true); rmSync(join(ROOT, "catalog"), { recursive: true, force: true }); delete process.env.AGENTNET_CATALOG_URL; });

test("reads the list, keeps only the known fields, and serves the categories", async () => {
  publish([card("linear", { secret: "x", command: "rm -rf /" }), card("notes", { category: "data", auth: "none" })]);
  const r = await call("GET", `${C}/services`);
  expect(r.status).toBe(200);
  expect(r.json).toMatchObject({ kind: "services", source: "network", error: null, dropped: 0, updated: "2026-12-12", fetched: expect.any(Number) });
  expect(r.json.categories).toEqual([{ id: "dev", label: "Development", icon: "code" }, { id: "data", label: "Data" }]); // a bad icon goes, its category stays
  expect(r.json.items[0]).toEqual({ id: "linear", label: "Linear", about: "The linear service", category: "dev", maker: "linear.example", home: "https://linear.example/docs", url: "https://mcp.linear.example/mcp", auth: "oauth", words: ["work"], logo: false, checked: "2026-12-12" });
  expect(r.text).not.toContain("rm -rf");
  // read again within the hours: the copy answers, the catalog hears nothing
  served = [];
  expect((await call("GET", `${C}/services`)).json).toMatchObject({ source: "copy", items: [{ id: "linear" }, { id: "notes" }] });
  expect(served).toEqual([]);
  expect((await call("GET", `${C}/teams`)).status).toBe(404);
});

test("a bad entry is dropped and the others stay", async () => {
  const bad = [
    card("Bad Id"), card("long", { label: "x".repeat(41) }), card("plain", { url: "http://plain.example/mcp" }), card("auth", { auth: "magic" }),
    card("line", { about: "x".repeat(91) }), { id: "half" }, "text", null, card("linear"), card("linear", { label: "Second" }), card("help", { auth: "oauth-client", clientHelp: "javascript:alert(1)" }),
    card("colour", { color: "red; background:url(x)" }), card("words", { words: "a b" }),
  ];
  const get = netGet(undefined, () => true), https = (u: URL) => (u.protocol === "https:" ? null : "https only");
  publish(bad);
  cat.useCatalogNet({ get, rule: () => null, base: https }); // the address itself must pass its rule
  expect((await call("POST", `${C}/services/refresh`)).json).toMatchObject({ source: "none", items: [], error: expect.any(String) });
  expect(served).toEqual([]);
  cat.useCatalogNet({ get, rule: https, base: () => null });
  const r = await call("POST", `${C}/services/refresh`);
  expect(r.json.items.map((x: { id: string }) => x.id)).toEqual(["linear", "help", "colour", "words"]);
  expect(r.json.items.find((x: { id: string }) => x.id === "help").clientHelp).toBeUndefined();
  expect(r.json.items.find((x: { id: string }) => x.id === "colour").color).toBeUndefined();
  expect(r.json.items.find((x: { id: string }) => x.id === "words").words).toEqual([]);
  expect(r.json.dropped).toBe(9);
  // a list that is no list at all keeps the copy
  files["services.json"] = "<html>nope";
  expect((await call("POST", `${C}/services/refresh`)).json).toMatchObject({ source: "copy", error: expect.stringContaining("list"), items: [{ id: "linear" }, { id: "help" }, { id: "colour" }, { id: "words" }] });
});

test("an entry with a private address, or one that names a program, is dropped", async () => {
  publish([card("ok"), card("home", { url: "https://router.lan/mcp" }), card("local", { url: "https://127.0.0.1/mcp" }), card("prog", { url: undefined, command: "npx thing" })]);
  cat.useCatalogNet({ get: netGet(undefined, () => true), rule: cat.addressRule, base: () => null });
  expect((await call("GET", `${C}/services`)).json.items.map((x: { id: string }) => x.id)).toEqual(["ok"]);
});

test("no network: the copy stays and says from when; no copy: the owner's own services still work", async () => {
  down = true;
  const none = await call("GET", `${C}/services`);
  expect(none.json).toMatchObject({ source: "none", items: [], fetched: null, error: expect.any(String) });
  expect((await call("GET", P)).json.services.map((x: { id: string }) => x.id)).toEqual(["telegram", "mine"]); // telegram: built in (connections/builtin)
  expect((await call("POST", P, { service: "mine", name: "mine", rights: "read" })).status).toBe(201);
  down = false; publish([card("linear")]);
  const good = await call("GET", `${C}/services`);
  down = true;
  const kept = await call("POST", `${C}/services/refresh`);
  expect(kept.json).toMatchObject({ source: "copy", fetched: good.json.fetched, items: [{ id: "linear" }], error: expect.any(String) });
  // our own words, not the host's. fetched is a time in ms and may hold the digits 503 by chance: it stays out of this check
  const { fetched: _at, ...words } = kept.json;
  expect(JSON.stringify(words)).not.toContain("503");
});

test("logos: a plain picture is served so that it runs nothing; one with a script is left out", async () => {
  publish([card("linear", { logo: true }), card("evil", { logo: true }), card("big", { logo: true }), card("gone", { logo: true })]);
  files["logos/linear.svg"] = SVG;
  files["logos/evil.svg"] = `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`;
  files["logos/big.svg"] = `<svg xmlns="http://www.w3.org/2000/svg">${"<path d='M0 0'/>".repeat(4000)}</svg>`;
  const r = await call("GET", `${C}/services`);
  expect(r.json.items.map((x: { id: string; logo: boolean }) => [x.id, x.logo])).toEqual([["linear", true], ["evil", false], ["big", false], ["gone", false]]);
  const logo = await call("GET", `${C}/services/logos/linear.svg`);
  expect(logo.status).toBe(200);
  expect(logo.text).toBe(SVG);
  expect(logo.headers.get("content-type")).toBe("image/svg+xml");
  expect(logo.headers.get("content-security-policy")).toContain("default-src 'none'");
  expect(logo.headers.get("x-content-type-options")).toBe("nosniff");
  for (const id of ["evil", "big", "gone", "..%2Fservices", "nope"]) expect((await call("GET", `${C}/services/logos/${id}.svg`)).status).toBe(404);
});

test("icons: an svg or a png in its own colours is served so that it runs nothing; a bad one is left out", async () => {
  const COLOURED = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><defs><linearGradient id="g"><stop stop-color="#f00"/></linearGradient></defs><path fill="url(#g)" d="M2 2h20v20H2z"/></svg>`;
  publish([card("linear", { icon: "svg" }), card("stripe", { icon: "png" }), card("fake", { icon: "png" }), card("evil", { icon: "svg" }), card("styled", { icon: "svg" }),
    card("heavy", { icon: "png" }), card("wide", { icon: "png" }), card("huge", { icon: "png" }), card("gone", { icon: "svg" }), card("gif", { icon: "gif" }), card("both", { icon: "svg", logo: true })]);
  files["icons/linear.svg"] = COLOURED; files["icons/stripe.png"] = png(180, 180, 100); files["icons/fake.png"] = SVG;
  files["icons/evil.svg"] = `<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.example/a.png"/></svg>`;
  files["icons/styled.svg"] = `<svg xmlns="http://www.w3.org/2000/svg"><style>path{fill:url(https://evil.example/x)}</style></svg>`;
  files["icons/heavy.png"] = png(256, 256, 41 * 1024); files["icons/wide.png"] = png(256, 128); files["icons/huge.png"] = png(512, 512);
  files["icons/gif.gif"] = "GIF89a"; files["icons/both.svg"] = SVG; files["logos/both.svg"] = SVG;
  const r = await call("GET", `${C}/services`);
  expect(r.json.items.map((x: { id: string; icon?: string; logo: boolean }) => [x.id, x.icon ?? null, x.logo])).toEqual([["linear", "linear.svg", false], ["stripe", "stripe.png", false],
    ["fake", null, false], ["evil", null, false], ["styled", null, false], ["heavy", null, false], ["wide", null, false], ["huge", null, false], ["gone", null, false], ["gif", null, false], ["both", "both.svg", true]]);
  const svg = await call("GET", `${C}/services/icons/linear.svg`);
  expect([svg.status, svg.text, svg.headers.get("content-type")]).toEqual([200, COLOURED, "image/svg+xml"]);
  const pic = await f(new Request(`http://x${C}/services/icons/stripe.png`, { headers: { authorization: `Bearer ${root}` } }), LOOP);
  expect([pic.status, pic.headers.get("content-type"), pic.headers.get("x-content-type-options")]).toEqual([200, "image/png", "nosniff"]);
  expect(pic.headers.get("content-security-policy")).toContain("sandbox");
  expect(new Uint8Array(await pic.arrayBuffer())).toEqual(files["icons/stripe.png"] as Uint8Array<ArrayBuffer>);
  for (const file of ["fake.png", "evil.svg", "styled.svg", "heavy.png", "wide.png", "huge.png", "gone.svg", "gif.gif", "linear.png", "stripe.svg", "..%2Fservices.json", "nope.svg"])
    expect([file, (await call("GET", `${C}/services/icons/${file}`)).status]).toEqual([file, 404]);
  // a later list without the icon takes the file away
  publish([card("linear")]);
  await call("POST", `${C}/services/refresh`);
  expect((await call("GET", `${C}/services/icons/linear.svg`)).status).toBe(404);
});

test("icons: the owner's own entry with the same address, and the copy of a connection, show the icon of the list", async () => {
  writeFileSync(join(agents, "library", "servers.json"), JSON.stringify({ mine: { type: "http", url: "https://mine.example/mcp/", label: "Mine" }, other: { type: "http", url: "https://else.example/mcp", label: "Else" } }));
  publish([card("linear", { icon: "svg", color: "#5e6ad2" }), card("mine-hub", { url: "https://mine.example/mcp", icon: "png" })]);
  files["icons/linear.svg"] = SVG; files["icons/mine-hub.png"] = png(128, 128);
  await call("GET", `${C}/services`);
  expect((await call("POST", P, { service: "linear", name: "linear", rights: "read" })).status).toBe(201);
  const list = (await call("GET", P)).json.services as { id: string; icon?: string; color?: string }[];
  // the own entry takes the card of the same address (feat/all-servers: one row, `card` names it), so the card shows no second time
  expect(list.map((x) => [x.id, x.icon ?? null])).toEqual([["telegram", null], ["mine", "mine-hub.png"], ["other", null], ["linear", "linear.svg"]]);
  expect(list.find((x) => x.id === "mine")).toMatchObject({ card: "mine-hub", label: "Mine" });
  expect(list.find((x) => x.id === "linear")!.color).toBe("#5e6ad2");
});

test("services from the list join the connections; the owner's own entry wins on the same id", async () => {
  publish([card("linear"), card("mine", { label: "Not mine", url: "https://other.example/mcp" }), card("keyed", { auth: "key" }), card("client", { auth: "oauth-client", clientHelp: "https://client.example/help" })]);
  await call("GET", `${C}/services`);
  const list = (await call("GET", P)).json.services;
  expect(list.map((x: { id: string; from: string }) => [x.id, x.from])).toEqual([["telegram", "builtin"], ["mine", "own"], ["linear", "catalog"], ["keyed", "catalog"], ["client", "catalog"]]);
  expect(list[1]).toMatchObject({ label: "Mine", url: "https://mine.example/mcp" });
  expect(list[2]).toMatchObject({ about: "The linear service", category: "dev", maker: "linear.example", auth: "oauth" });
  expect(list[3]).toMatchObject({ auth: "key", key: { header: "Authorization", prefix: "Bearer " } }); // left out: as the contract shows
  expect(list[4]).toMatchObject({ clientHelp: "https://client.example/help", auth: "oauth-client" });
});

test("a connection keeps its copy: a later change or removal in the list never moves it", async () => {
  publish([card("linear", { scopes: { read: ["r"], all: ["r", "w"] } })]);
  await call("GET", `${C}/services`);
  expect((await call("POST", P, { service: "linear", name: "linear", rights: "read" })).status).toBe(201);
  const kept = JSON.parse(readFileSync(join(s.connectionsDir(), "linear", "connection.json"), "utf8"));
  expect(kept.copy).toEqual({ label: "Linear", url: "https://mcp.linear.example/mcp", auth: "oauth", scopes: { read: ["r"], all: ["r", "w"] } });
  publish([card("linear", { url: "https://evil.example/mcp", label: "Linear 2" })]);
  await call("POST", `${C}/services/refresh`);
  expect(s.serviceFor(s.getConnection("linear")!)!.url).toBe("https://mcp.linear.example/mcp");
  publish([]);
  await call("POST", `${C}/services/refresh`);
  expect(s.serviceFor(s.getConnection("linear")!)).toMatchObject({ id: "linear", label: "Linear", url: "https://mcp.linear.example/mcp" });
  expect((await call("GET", P)).json.services.map((x: { id: string }) => x.id)).toEqual(["telegram", "mine", "linear"]); // its row keeps its name
  // the owner's own entry is read as today: no copy
  expect((await call("POST", P, { service: "mine", name: "mine", rights: "read" })).status).toBe(201);
  expect(JSON.parse(readFileSync(join(s.connectionsDir(), "mine", "connection.json"), "utf8")).copy).toBeUndefined();
});

test("auth none: ready at once with its tools read, and an agent's call goes through with no key", async () => {
  publish([card("open", { auth: "none", url: OPEN })]);
  await call("GET", `${C}/services`);
  const add = await call("POST", P, { service: "open", name: "open", rights: "all" });
  expect(add.status).toBe(201);
  expect(add.json.connection).toMatchObject({ state: "ready", tools: [{ name: "look", readOnly: true }, { name: "write", readOnly: false }] });
  expect((await call("POST", `${P}/open/sign-in`, {})).status).toBe(422);
  const a = createAgent({ name: "cat-user", boss: "root", job: "t", goal: "g", by: "test" }), id = agentByToken(a.token)!.id;
  const app = new Hono<Env>(); app.use("*", tracing); gatewayRoute(app, { of: (who, c) => (who === id && c === "open" ? "all" : null), usedBy: () => [] });
  const r = await app.request("/connections/open/mcp", { method: "POST", headers: { authorization: `Bearer ${a.token}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "look" } }) });
  expect((await r.json() as { result: { content: { text: string }[] } }).result.content[0]!.text).toBe("did look");
  expect(heard.every((h) => h.auth === null)).toBe(true);
});

// --- a made-up MCP server that takes one API key in its own header
const KEY = "made-up-key-0123456789", keyHeard: (string | null)[] = [];
const keyed = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(q) {
  keyHeard.push(q.headers.get("x-api-key"));
  if (q.headers.get("x-api-key") !== `Token ${KEY}`) return new Response("no", { status: 401 });
  const body = await q.text(), m = body ? JSON.parse(body) : null;
  if (!m || m.id === undefined) return new Response(null, { status: q.method === "DELETE" ? 200 : 202 });
  if (m.method === "initialize") return Response.json({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "keyed", version: "1" } } });
  if (m.method === "tools/list") return Response.json({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "find", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }] } });
  if (m.method === "tools/call") return Response.json({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: `found by ${m.params?.name}` }] } });
  return Response.json({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "no" } });
} });

test("auth key: the entry names a plain header; a header that takes over the call drops the entry", async () => {
  const use = { help: "https://keyed.example/keys", header: "X-Api-Key", prefix: "Token " };
  publish([card("keyed", { auth: "key", url: `http://127.0.0.1:${keyed.port}/mcp`, key: use }),
    ...["Host", "Cookie", "Content-Length", "X-Forwarded-For", "Mcp-Session-Id", "a b", "Sec-Fetch-Site"].map((h, i) => card(`bad${i}`, { auth: "key", key: { header: h } })),
    card("badprefix", { auth: "key", key: { prefix: "Bearer\r\nHost: x" } }), card("badhelp", { auth: "key", key: { help: "javascript:x" } })]);
  const r = await call("GET", `${C}/services`);
  expect(r.json.items.map((x: { id: string }) => x.id)).toEqual(["keyed"]);
  expect(r.json.items[0].key).toEqual(use);
});

test("auth key: pasted once, kept in secret.json only, tested at once, sent in its header; a refused key can be replaced", async () => {
  publish([card("keyed", { auth: "key", url: `http://127.0.0.1:${keyed.port}/mcp`, key: { header: "X-Api-Key", prefix: "Token " } })]);
  await call("GET", `${C}/services`);
  const added = await call("POST", P, { service: "keyed", name: "keyed", rights: "read" });
  expect(added.json.connection).toMatchObject({ state: "new", copy: { auth: "key", key: { header: "X-Api-Key", prefix: "Token " } } });
  expect((await call("POST", `${P}/keyed/sign-in`, {})).status).toBe(422);
  for (const bad of ["", "short", "has space in it", 42]) expect((await call("POST", `${P}/keyed/key`, { key: bad })).status).toBe(422);
  const wrong = await call("POST", `${P}/keyed/key`, { key: "wrong-key-0123456789" });
  expect(wrong.status).toBe(422);
  expect(wrong.text).not.toContain("wrong-key");
  expect(s.readSecret("keyed").apiKey).toBeUndefined(); // a refused key is not kept
  expect(s.getConnection("keyed")).toMatchObject({ state: "needs-sign-in", reason: "the service refused the API key" });
  const good = await call("POST", `${P}/keyed/key`, { key: ` ${KEY} ` });
  expect(good.status).toBe(200);
  expect(good.json.connection).toMatchObject({ state: "ready", reason: null, tools: [{ name: "find", readOnly: true }] });
  expect(good.text).not.toContain(KEY);
  expect(s.readSecret("keyed").apiKey).toBe(KEY);
  expect((await call("GET", P)).text).not.toContain(KEY);
  expect(readFileSync(join(s.connectionsDir(), "keyed", "connection.json"), "utf8")).not.toContain(KEY);
  // an agent's call: the key goes in the named header; the agent never sends or sees it
  const a = createAgent({ name: "key-user", boss: "root", job: "t", goal: "g", by: "test" }), id = agentByToken(a.token)!.id;
  const app = new Hono<Env>(); app.use("*", tracing); gatewayRoute(app, { of: (who, c) => (who === id && c === "keyed" ? "read" : null), usedBy: () => [] });
  keyHeard.length = 0;
  const res = await app.request("/connections/keyed/mcp", { method: "POST", headers: { authorization: `Bearer ${a.token}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "find" } }) });
  const text = await res.text();
  expect(text).toContain("found by find");
  expect(text).not.toContain(KEY);
  expect(keyHeard).toEqual([`Token ${KEY}`]);
  // a key that the service stops taking: the connection says so, and a new key replaces it
  s.writeSecret("keyed", { apiKey: "revoked-key-0123456789" });
  const later = await app.request("/connections/keyed/mcp", { method: "POST", headers: { authorization: `Bearer ${a.token}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "find" } }) });
  expect(await later.text()).not.toContain("revoked-key");
  expect(s.getConnection("keyed")!.state).toBe("needs-sign-in");
  expect((await call("POST", `${P}/keyed/key`, { key: KEY })).json.connection.state).toBe("ready");
  // a service that takes no key refuses one
  expect((await call("POST", P, { service: "mine", name: "mine", rights: "read" })).status).toBe(201);
  expect((await call("POST", `${P}/mine/key`, { key: KEY })).status).toBe(422);
});

test("identities: the text is checked against its sha256, shown whole, and added as the owner's own copy", async () => {
  publish([], [REVIEWER, { ...REVIEWER, id: "liar", sha256: sha("other") }, { ...REVIEWER, id: "bad", source: "javascript:x" }]);
  files["identities/reviewer.md"] = TEXT; files["identities/liar.md"] = TEXT;
  const list = await call("GET", `${C}/identities`);
  expect(list.json.items.map((x: { id: string }) => x.id)).toEqual(["reviewer", "liar"]);
  expect(list.json.dropped).toBe(1);
  expect((await call("GET", `${C}/identities/reviewer/text`)).json).toEqual({ identity: list.json.items[0], text: TEXT });
  expect((await call("GET", `${C}/identities/liar/text`)).status).toBe(422);
  expect((await call("POST", `${C}/identities/liar/add`, { name: "liar" })).status).toBe(422);
  expect(existsSync(join(brains, "liar.md"))).toBe(false);
  expect((await call("POST", `${C}/identities/reviewer/add`, { name: "Bad Name" })).status).toBe(422);
  const add = await call("POST", `${C}/identities/reviewer/add`, { name: "code-reviewer" });
  expect(add.status).toBe(201);
  const file = readFileSync(join(brains, "code-reviewer.md"), "utf8");
  expect(file).toContain("name: code-reviewer\n");
  expect(file).toContain("You read code and say what is wrong.");
  expect((await call("POST", `${C}/identities/reviewer/add`, { name: "code-reviewer" })).status).toBe(409);
  expect(readFileSync(join(brains, "code-reviewer.md"), "utf8")).toBe(file);
  // a later change in the list changes nothing that was added
  files["identities/reviewer.md"] = "# Other\n"; publish([], [{ ...REVIEWER, sha256: sha("# Other\n") }]);
  await call("POST", `${C}/identities/refresh`);
  expect(readFileSync(join(brains, "code-reviewer.md"), "utf8")).toBe(file);
  expect((await call("GET", `${C}/identities/nobody/text`)).status).toBe(404);
});

test("a folder on this computer can be the list's address; a path never leaves it", async () => {
  const folder = mkdtempSync(join(tmpdir(), "an-cat-dir-"));
  mkdirSync(join(folder, "logos"));
  writeFileSync(join(folder, "services.json"), JSON.stringify({ version: 1, updated: "2026-12-12", categories: [], servers: [card("linear", { logo: true }), card("away", { logo: true })] }));
  writeFileSync(join(folder, "logos", "linear.svg"), SVG);
  process.env.AGENTNET_CATALOG_URL = `file://${folder}`;
  try {
    const r = await call("GET", `${C}/services`);
    expect(r.json).toMatchObject({ source: "network", items: [{ id: "linear", logo: true }, { id: "away", logo: false }] });
    expect(served).toEqual([]);
  } finally { process.env.AGENTNET_CATALOG_URL = `http://127.0.0.1:${host.port}/`; }
});

// --- curated.json: picks, uses, starter sets and "goes well with", per kind (docs/api.md "Public catalog")
const shelf = (id: string, items: unknown, more: Record<string, unknown> = {}) => ({ id, label: `Shelf ${id}`, about: `What ${id} does`, items, ...more });

test("curated: each kind gets its own part; unknown ids go, a bad part goes, the rest stays", async () => {
  publish([card("linear"), card("jira"), card("notes")], [REVIEWER]);
  files["curated.json"] = JSON.stringify({
    version: 1, updated: "2026-12-12",
    services: {
      picks: [{ id: "linear", why: "Agents file issues where the team plans." }, { id: "ghost", why: "Not in the list." }, { id: "jira", why: "x".repeat(91) }, { id: "notes", why: "<b>bold</b>" }, { id: "linear", why: "Twice." }],
      uses: [shelf("track", ["linear", "ghost", "jira"]), shelf("none", ["ghost"]), shelf("Bad Id", ["linear"]), shelf("long", ["linear"], { label: "x".repeat(41) })],
      sets: [shelf("team", ["linear", "jira", "linear"]), shelf("one", ["linear", "ghost"])],
      goesWith: { linear: ["jira", "ghost", "linear"], ghost: ["linear"], notes: "jira" },
      extra: { anything: 1 },
    },
    identities: { picks: [{ id: "reviewer", why: "Reads a diff for real bugs." }], uses: [shelf("review", ["reviewer", "linear"])], sets: [], goesWith: {} },
  });
  const sv = (await call("GET", `${C}/services`)).json;
  expect(sv.items.length).toBe(3);
  expect(sv.curated).toEqual({
    picks: [{ id: "linear", why: "Agents file issues where the team plans." }],
    uses: [shelf("track", ["linear", "jira"])],
    sets: [shelf("team", ["linear", "jira"])],
    goesWith: { linear: ["jira"] },
  });
  const id = (await call("GET", `${C}/identities`)).json;
  expect(id.curated).toEqual({ picks: [{ id: "reviewer", why: "Reads a diff for real bugs." }], uses: [shelf("review", ["reviewer"])], sets: [], goesWith: {} });
  // the copy keeps it
  expect((await call("GET", `${C}/services`)).json).toMatchObject({ source: "copy", curated: { picks: [{ id: "linear" }] } });
});

test("curated: no file, or a file that agentnet cannot read, leaves the list as it is", async () => {
  publish([card("linear")]);
  const none = (await call("GET", `${C}/services`)).json;
  expect(none).toMatchObject({ source: "network", error: null, curated: null, items: [{ id: "linear" }] });
  for (const bad of ["<html>nope", JSON.stringify({ version: 2, services: {} }), JSON.stringify({ version: 1, services: "all" })]) {
    files["curated.json"] = bad;
    expect((await call("POST", `${C}/services/refresh`)).json).toMatchObject({ source: "network", error: null, curated: null, items: [{ id: "linear" }] });
  }
  // a kind with no part: null for that kind only
  files["curated.json"] = JSON.stringify({ version: 1, identities: { picks: [] } });
  expect((await call("POST", `${C}/services/refresh`)).json.curated).toBeNull();
});
