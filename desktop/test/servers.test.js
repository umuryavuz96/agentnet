// The server list, pairing, token storage and switching, against fake pair endpoints (src/net/pair.ts), without
// Electron.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHANNEL, createServers, nameOf, parseAddress, readList, serveServers } from "../src/servers.js";

const dir = mkdtempSync(join(tmpdir(), "agentnet-servers-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const localOrigin = "http://127.0.0.1:3096";
const remote = "http://home-box:3096";
const TOKEN = "device-token-plain-0123456789";

describe("parseAddress", () => {
  test("a bare host gets agentnet's port; a typed port or a URL keeps its own", () => {
    expect(parseAddress("home-box")).toEqual({ origin: "http://home-box:3096" });
    expect(parseAddress("  box.example.ts.net/ ")).toEqual({ origin: "http://box.example.ts.net:3096" });
    expect(parseAddress("10.0.0.2:4000")).toEqual({ origin: "http://10.0.0.2:4000" });
    expect(parseAddress("home-box:80")).toEqual({ origin: "http://home-box" });
    expect(parseAddress("[fd7a:115c:a1e0::1]")).toEqual({ origin: "http://[fd7a:115c:a1e0::1]:3096" });
    expect(parseAddress("https://box.example.ts.net")).toEqual({ origin: "https://box.example.ts.net" });
    expect(parseAddress("http://home-box:5000/#/agents?x=1")).toEqual({ origin: "http://home-box:5000" });
  });
  test("anything else is refused in plain words", () => {
    expect(parseAddress("   ").error).toBe("Type the server's address.");
    for (const bad of ["ftp://box", "file:///etc/hosts", "two words", "http://", "user:pw@box", "https://user@box"]) {
      expect(parseAddress(bad).error).toContain("not a server address");
    }
  });
  test("a short name: the host's first label, an address whole", () => {
    expect(nameOf("http://box.example.ts.net:3096")).toBe("box");
    expect(nameOf("http://10.0.0.2:3096")).toBe("10.0.0.2");
    expect(nameOf("http://127.0.0.1:3429")).toBe("127.0.0.1:3429");
  });
});

test("a broken or odd file keeps this Mac", () => {
  for (const text of ["", "{", "[]", '{"active":"x","servers":[{"id":"local","name":"n","origin":"http://a:1"},{"id":"y"}]}']) {
    expect(readList(text)).toEqual({ active: "local", servers: [] });
  }
});

/** A reversible stand-in for safeStorage whose output never contains the text. */
const crypt = {
  available: () => true,
  encrypt: (t) => `enc:${Buffer.from([...Buffer.from(t)].map((b) => b ^ 0x5a)).toString("base64")}`,
  decrypt: (s) => Buffer.from([...Buffer.from(s.slice(4), "base64")].map((b) => b ^ 0x5a)).toString(),
};

/** Fake agentnet servers by origin: health, pair start and poll, the device list. */
function net() {
  const hosts = {};
  const calls = [];
  const host = (origin) => (hosts[origin] ??= { up: true, start: 200, replies: [], devices: new Map(), expires: 600 });
  const fetch = async (url, init = {}) => {
    const u = new URL(url), h = hosts[u.origin];
    calls.push({ url: String(url), init });
    if (!h?.up) throw new TypeError("fetch failed");
    if (u.pathname === "/v1/health") return Response.json({ name: h.other ? "something" : "agentnet" });
    if (u.pathname === "/v1/pair/start") {
      return h.start === 200 ? Response.json({ device_code: "dev-1", user_code: "BCDF-GHJK", expires_in: h.expires, interval: 5 }) : new Response("{}", { status: h.start });
    }
    if (u.pathname === "/v1/pair/poll") {
      const next = h.replies.shift() ?? "authorization_pending";
      if (next === "down") throw new TypeError("fetch failed");
      if (next === "approved") { h.devices = new Map([["d1", TOKEN]]); return Response.json({ access_token: TOKEN, device_id: "d1", token_type: "bearer" }); }
      return Response.json({ error: next }, { status: 400 });
    }
    if (u.pathname === "/api/v1/pair/devices") {
      const bearer = init.headers.authorization.slice(7);
      if (![...h.devices.values()].includes(bearer)) return new Response("{}", { status: 401 });
      return Response.json({ devices: [...h.devices.keys()].map((id) => ({ id })) });
    }
    return new Response("{}", { status: 404 });
  };
  return { host, fetch, calls };
}

let files = 0;
function setup({ file = join(dir, `servers-${++files}.json`), ...over } = {}) {
  const n = net(), log = [], states = [];
  let clock = 1_000_000;
  const servers = createServers({
    file, crypt, localOrigin, device: "test-mac: agentnet desktop", fetch: n.fetch, now: () => clock,
    sleep: async (ms) => { clock += ms; await new Promise((r) => setImmediate(r)); },
    leaving: () => log.push(`leave ${servers.activeId()}`),
    entered: (id) => log.push(`enter ${id}`),
    changed: (s) => states.push(s),
    removed: (origin) => log.push(`removed ${origin}`),
    ...over,
  });
  return { servers, n, log, states, file };
}
async function pair(s, replies = ["approved"], address = "home-box") {
  s.n.host(remote).replies = replies;
  await s.servers.add(address);
  await s.servers.settled();
}

describe("pairing", () => {
  test("this Mac comes first and is the default", () => {
    const { servers } = setup();
    expect(servers.state()).toMatchObject({ active: "local", local: { id: "local", name: "This Mac", address: "127.0.0.1:3096" }, servers: [], pairing: null });
    expect(servers.activeOrigin()).toBe(localOrigin);
  });

  test("the code shows while the poll waits; approved = saved and switched to", async () => {
    const s = setup();
    s.n.host(remote).replies = ["authorization_pending", "down", "authorization_pending", "approved"];
    const shown = await s.servers.add("home-box");
    expect(shown.pairing).toMatchObject({ phase: "code", address: "home-box:3096", code: "BCDF-GHJK" });
    expect(shown.servers).toEqual([]);
    await s.servers.settled();
    const state = s.servers.state(), [saved] = state.servers;
    expect(saved).toMatchObject({ name: "home-box", address: "home-box:3096", live: true, removed: false });
    expect(state.active).toBe(saved.id);
    expect(state.pairing).toBeNull();
    expect(s.log).toEqual(["leave local", `enter ${saved.id}`]);
    const start = s.n.calls.find((c) => c.url.endsWith("/v1/pair/start"));
    expect(JSON.parse(start.init.body)).toEqual({ name: "test-mac: agentnet desktop" });
  });

  test("the token is kept encrypted, in a 0600 file, and no state or page ever gets it", async () => {
    const s = setup();
    await pair(s);
    const kept = readFileSync(s.file, "utf8");
    expect(kept).not.toContain(TOKEN);
    expect(kept).toContain("enc:");
    expect(statSync(s.file).mode & 0o777).toBe(0o600);
    expect(JSON.stringify(s.states)).not.toContain(TOKEN);
    expect(JSON.stringify(s.states)).not.toContain("enc:");
  });

  test("the choice is remembered, with the token", async () => {
    const s = setup();
    await pair(s);
    const again = setup({ file: s.file }).servers;
    expect(again.activeOrigin()).toBe(remote);
    expect(again.bearerFor({ url: `${remote}/`, resourceType: "mainFrame" })).toBe(TOKEN);
  });

  for (const [reply, message] of [
    ["access_denied", "The request was denied on that server."],
    ["expired_token", "The code expired before it was approved."],
    ["invalid_grant", "The code expired before it was approved."],
  ]) {
    test(`${reply}: a plain message, nothing saved`, async () => {
      const s = setup();
      await pair(s, [reply]);
      expect(s.servers.state().pairing).toEqual({ phase: "failed", address: "home-box:3096", message });
      expect(s.servers.state().servers).toEqual([]);
      expect(s.servers.activeId()).toBe("local");
    });
  }

  test("a code nobody answers ends by its own time", async () => {
    const s = setup();
    s.n.host(remote).expires = 12;
    await pair(s, []);
    expect(s.servers.state().pairing.message).toBe("The code expired before it was approved.");
  });

  test("an address that does not answer, or is not agentnet: a plain error, nothing saved", async () => {
    const s = setup();
    for (const make of [() => {}, () => { s.n.host(remote).other = true; }]) {
      make();
      const state = await s.servers.add("home-box");
      expect(state.pairing).toEqual({ phase: "failed", address: "home-box:3096", message: "No agentnet server answers at home-box:3096." });
    }
    expect(() => readFileSync(s.file)).toThrow();
  });

  test("this Mac's own address, an old server, too many requests, no Keychain", async () => {
    const s = setup();
    for (const own of ["127.0.0.1", "localhost:3096"]) expect((await s.servers.add(own)).pairing.message).toBe("That is this Mac. It is already in the list.");
    for (const [status, message] of [[404, "That agentnet is too old to pair. Update it first."], [429, "Too many pairing requests. Try again in a minute."], [500, "That server did not give a code (HTTP 500)."]]) {
      s.n.host(remote).start = status;
      expect((await s.servers.add("home-box")).pairing.message).toBe(message);
    }
    const locked = setup({ crypt: { ...crypt, available: () => false } });
    expect((await locked.servers.add("home-box")).pairing.message).toContain("Keychain");
    expect(locked.n.calls).toEqual([]);
  });

  test("cancel ends the poll; a late approval is not taken", async () => {
    const s = setup();
    s.n.host(remote).replies = ["authorization_pending", "approved"];
    await s.servers.add("home-box");
    s.servers.cancel();
    await s.servers.settled();
    expect(s.servers.state()).toMatchObject({ active: "local", servers: [], pairing: null });
  });
});

describe("switching and removing", () => {
  test("to this Mac and back; the shown one is left before the change", async () => {
    const s = setup();
    await pair(s);
    const id = s.servers.activeId();
    s.log.length = 0;
    expect(s.servers.switchTo("local")).toBe(true);
    s.servers.switchTo("local");
    s.servers.switchTo(id);
    expect(s.servers.switchTo("nobody")).toBe(false);
    expect(s.log).toEqual([`leave ${id}`, "enter local", "leave local", `enter ${id}`]);
    expect(setup({ file: s.file }).servers.activeId()).toBe(id);
  });

  test("removing the shown server goes back to this Mac and forgets it", async () => {
    const s = setup();
    await pair(s);
    const id = s.servers.activeId();
    s.log.length = 0;
    s.servers.remove(id);
    expect(s.log).toEqual([`leave ${id}`, `removed ${remote}`, "enter local"]);
    expect(s.servers.state().servers).toEqual([]);
    expect(s.servers.bearerFor({ url: `${remote}/`, resourceType: "mainFrame" })).toBeNull();
    s.servers.remove("local");
    expect(s.servers.activeId()).toBe("local");
  });

  test("the live dots follow who answers", async () => {
    const s = setup();
    await pair(s);
    s.n.host(localOrigin).up = true;
    expect((await s.servers.refresh()).local.live).toBe(true);
    s.n.host(remote).up = false;
    expect((await s.servers.refresh()).servers[0].live).toBe(false);
  });
});

describe("the token on requests", () => {
  test("only for the shown server's origin, its own pages and navigations to it", async () => {
    const s = setup();
    await pair(s);
    const ask = (url, pageUrl, resourceType = "xhr") => s.servers.bearerFor({ url, pageUrl, resourceType });
    expect(ask(`${remote}/api/v1/x`, `${remote}/#/agents`)).toBe(TOKEN);
    expect(ask("ws://home-box:3096/stream", `${remote}/`)).toBe(TOKEN);
    expect(ask(`${remote}/v1/panel/checks`, undefined)).toBe(TOKEN); // the app itself
    expect(ask(`${remote}/`, "file:///app/offline.html", "mainFrame")).toBe(TOKEN);
    for (const [url, page] of [
      ["http://home-box:3097/api", `${remote}/`], ["https://example.com/", `${remote}/`], [`${localOrigin}/api`, `${remote}/`],
      [`${remote}/api/v1/x`, "https://example.com/"], [`${remote}/api/v1/x`, `${localOrigin}/`],
    ]) expect(ask(url, page)).toBeNull();
    s.servers.switchTo("local");
    expect(ask(`${remote}/api/v1/x`, `${remote}/`)).toBeNull();
  });
});

describe("revoked", () => {
  test("a refused token is dropped and the server stays listed as removed; pairing again brings it back in place", async () => {
    const s = setup();
    await pair(s);
    const id = s.servers.activeId();
    expect(await s.servers.check()).toBe("ok");
    s.n.host(remote).devices = new Map();
    expect(await s.servers.check()).toBe("revoked");
    expect(s.servers.state().servers[0]).toMatchObject({ id, removed: true });
    expect(s.servers.activeId()).toBe(id);
    expect(readFileSync(s.file, "utf8")).not.toContain("enc:");
    expect(s.servers.bearerFor({ url: `${remote}/`, resourceType: "mainFrame" })).toBeNull();
    expect(await s.servers.check()).toBe("revoked");
    s.log.length = 0;
    s.n.host(remote).replies = ["approved"];
    await s.servers.pairAgain(id);
    await s.servers.settled();
    expect(s.servers.state().servers).toHaveLength(1);
    expect(s.servers.state().servers[0]).toMatchObject({ id, removed: false });
    expect(s.log).toEqual([`leave ${id}`, `enter ${id}`]);
  });

  test("a server that answers everyone still says it: the device is off its list", async () => {
    const s = setup();
    await pair(s);
    s.n.host(remote).devices = new Map([["other", TOKEN]]);
    expect(await s.servers.check()).toBe("revoked");
  });

  test("silent is not revoked; an unreadable key is its own answer; this Mac is always ok", async () => {
    const s = setup();
    await pair(s);
    s.n.host(remote).up = false;
    expect(await s.servers.check()).toBe("unreachable");
    expect(s.servers.state().servers[0].removed).toBe(false);
    const broken = setup({ file: s.file, crypt: { ...crypt, decrypt: () => { throw new Error("no key"); } } }).servers;
    expect(await broken.check()).toBe("nokey");
    s.servers.switchTo("local");
    expect(await s.servers.check()).toBe("ok");
  });
});

describe("the page bridge", () => {
  test("only this Mac's pages and the shown server's are answered, never with a token", async () => {
    const s = setup();
    let handler;
    serveServers({ ipcMain: { handle: (channel, fn) => { expect(channel).toBe(CHANNEL); handler = fn; } }, servers: s.servers, localOrigin });
    const from = (url, ...args) => handler({ senderFrame: { url } }, ...args);
    await expect(from("https://example.com/", "state")).rejects.toThrow("not allowed");
    await expect(from(`${remote}/`, "state")).rejects.toThrow("not allowed");
    await expect(from(`${localOrigin}/`, "token")).rejects.toThrow("unknown action");
    await pair(s);
    const state = await from(`${remote}/#/agents`, "state");
    expect(JSON.stringify(state)).not.toContain(TOKEN);
    expect((await from(`${localOrigin}/`, "switch", "local")).active).toBe("local");
  });
});

test("a saved file with an unknown active server starts on this Mac", () => {
  const file = join(dir, "odd.json");
  writeFileSync(file, JSON.stringify({ active: "gone", servers: [] }));
  expect(setup({ file }).servers.activeId()).toBe("local");
});
