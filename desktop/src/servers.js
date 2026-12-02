// The servers the app can show: this Mac's own (always first, the default) and saved remote ones. A remote server is
// added by pairing, the OAuth device flow of src/net/pair.ts: the app shows a code, the owner approves it on that
// server, and the poll returns a device token. The token is kept encrypted (Electron safeStorage, a Keychain key) and
// never reaches a page or a log. (agentnet-mac Sources/Shell/Model.swift: accounts, pairing, the 401 rule.)
// Plain Node (no Electron import), so `bun test` can load it.
const crypto = require("node:crypto");
const fs = require("node:fs");
const { sameOrigin } = require("./links");
const { defaults, isAgentnetHealth } = require("./server");

const LOCAL = "local";
const CHANNEL = "agentnet:servers";
const CHANGED = "agentnet:servers-changed";
const PORT = defaults().port;
const PROBE_MS = 2_500;
const ASK_MS = 8_000;

const parse = (url) => { try { return new URL(url); } catch { return null; } };
const isLoopbackHost = (h) => h === "localhost" || h === "[::1]" || /^127\./.test(h);

/** What the owner typed: a host, host:port or an http(s) URL. A bare host gets agentnet's port; a URL keeps its own.
 *  Only the origin is used. */
function parseAddress(text, port = PORT) {
  const typed = String(text ?? "").trim();
  if (!typed) return { error: "Type the server's address." };
  const bad = { error: "That is not a server address. Type a host name, or an http or https URL." };
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(typed);
  const url = parse(hasScheme ? typed : `http://${typed}`);
  if (!url || !["http:", "https:"].includes(url.protocol) || !url.hostname || url.username || url.password) return bad;
  if (!hasScheme && !/:\d+$/.test(typed.split(/[/?#]/)[0])) url.port = String(port);
  return { origin: url.origin };
}

/** A short name for the list: the first label of a host name; an IP address stays whole, with an unusual port. */
function nameOf(origin) {
  const url = new URL(origin), host = url.hostname;
  if (/^[\d.]+$/.test(host) || host.startsWith("[")) return url.port && url.port !== String(PORT) ? url.host : host;
  return host.split(".")[0];
}

const addressOf = (origin) => (origin.startsWith("http://") ? origin.slice("http://".length) : origin);

/** The saved list from the file's text. Anything odd is left out; an unknown active server means this Mac. */
function readList(text) {
  try {
    const s = JSON.parse(text);
    const servers = (Array.isArray(s.servers) ? s.servers : []).filter((x) => x && typeof x.id === "string" && x.id !== LOCAL
      && typeof x.name === "string" && parse(x.origin)?.origin === x.origin);
    return { active: servers.some((x) => x.id === s.active) ? s.active : LOCAL, servers };
  } catch { return { active: LOCAL, servers: [] }; }
}

const wait = (ms, signal) => new Promise((resolve) => {
  if (signal.aborted) return resolve();
  const done = () => { clearTimeout(timer); signal.removeEventListener("abort", done); resolve(); };
  const timer = setTimeout(done, ms);
  signal.addEventListener("abort", done);
});

/** `crypt`: { available(), encrypt(text) -> string, decrypt(string) -> text }. `leaving` runs before the shown server
 *  changes (while it is still the active one), `entered` after; `changed` gets every new public state; `removed` gets
 *  the origin of a server that was taken off the list. */
function createServers({
  file, crypt, localOrigin, device, appVersion = "", fetch = globalThis.fetch, sleep = wait, now = Date.now,
  leaving = () => {}, entered = () => {}, changed = () => {}, removed = () => {},
}) {
  let data = readList((() => { try { return fs.readFileSync(file, "utf8"); } catch { return ""; } })());
  const live = new Map();   // id -> true | false; absent = not looked yet
  const tokens = new Map(); // id -> decrypted token, memory only
  let pairing = null;       // what the pages show while a request runs or after it failed
  let attempt = null;       // the running request's AbortController
  let polling = Promise.resolve();

  const find = (id) => data.servers.find((s) => s.id === id) ?? null;
  const activeId = () => data.active;
  const active = () => find(data.active);
  const activeOrigin = () => active()?.origin ?? localOrigin;

  function save() {
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  function state() {
    const row = (id, name, origin, more) => ({ id, name, address: addressOf(origin), live: live.get(id) ?? null, ...more });
    return {
      active: data.active, appVersion,
      local: row(LOCAL, "This Mac", localOrigin, { removed: false }),
      servers: data.servers.map((s) => row(s.id, s.name, s.origin, { removed: !s.token })),
      pairing,
    };
  }
  const emit = () => changed(state());
  const show = (next) => { pairing = next; emit(); };

  function token(id = data.active) {
    const s = find(id);
    if (!s?.token) return null;
    if (!tokens.has(id)) { try { tokens.set(id, crypt.decrypt(s.token)); } catch { return null; } }
    return tokens.get(id);
  }

  /** The token a request of the app's session gets, else null: only the shown server's own origin, and only for its own
   *  pages (a page of another origin never borrows it), the app itself, or a navigation to it. */
  function bearerFor({ url, resourceType, pageUrl }) {
    const s = active();
    if (!s || !sameOrigin(String(url).replace(/^ws/, "http"), s.origin)) return null;
    if (resourceType !== "mainFrame" && pageUrl && !sameOrigin(pageUrl, s.origin)) return null;
    return token(s.id);
  }

  async function isAgentnet(origin) {
    try {
      const res = await fetch(`${origin}/v1/health`, { signal: AbortSignal.timeout(PROBE_MS), redirect: "error" });
      return isAgentnetHealth(await res.json());
    } catch { return false; }
  }

  /** The live dots: does each server answer now. */
  async function refresh() {
    await Promise.all([[LOCAL, localOrigin], ...data.servers.map((s) => [s.id, s.origin])].map(async ([id, origin]) => {
      const up = await isAgentnet(origin);
      if (live.get(id) !== up) { live.set(id, up); emit(); }
    }));
    return state();
  }

  function go(id) {
    leaving();
    data.active = id;
    save();
    emit();
    entered(id);
  }

  function switchTo(id) {
    if (id !== LOCAL && !find(id)) return false;
    if (id !== data.active) go(id);
    return true;
  }

  function cancel() {
    attempt?.abort();
    attempt = null;
    if (pairing) show(null);
  }

  function remove(id) {
    const s = find(id);
    if (!s) return;
    if (pairing?.address === addressOf(s.origin)) cancel();
    const was = data.active === id;
    if (was) leaving();
    data = { active: was ? LOCAL : data.active, servers: data.servers.filter((x) => x.id !== id) };
    tokens.delete(id); live.delete(id);
    save();
    emit();
    removed(s.origin);
    if (was) entered(LOCAL);
  }

  /** Approved: keep the server (the same address keeps its place) and show it. */
  function keep(origin, reply) {
    const have = data.servers.find((s) => s.origin === origin);
    const s = have ?? { id: crypto.randomUUID().slice(0, 8), name: nameOf(origin), origin };
    s.token = crypt.encrypt(reply.access_token);
    s.deviceId = String(reply.device_id ?? "");
    if (!have) data.servers.push(s);
    tokens.set(s.id, reply.access_token); live.set(s.id, true);
    pairing = null;
    go(s.id); // also when it is the shown one already: its pages load again with the new token
  }

  const post = (origin, path, body, signal) => fetch(`${origin}${path}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(ASK_MS)]),
  });

  /** Ask for the owner's answer until the code ends (RFC 8628 §3.4). A lost network is waited out. */
  async function poll(origin, start, expiresAt, signal, fail) {
    let every = Number(start.interval) > 0 ? Number(start.interval) : 5;
    const expired = "The code expired before it was approved.";
    for (;;) {
      await sleep(every * 1000, signal);
      if (signal.aborted) return;
      let res, reply;
      try {
        res = await post(origin, "/v1/pair/poll", { device_code: start.device_code }, signal);
        reply = await res.json();
      } catch { res = null; }
      if (signal.aborted) return;
      if (res?.ok && typeof reply?.access_token === "string" && reply.access_token) {
        attempt = null;
        try { return keep(origin, reply); } catch { return fail("The app could not save the new server's key."); }
      }
      if (reply?.error === "access_denied") return fail("The request was denied on that server.");
      if (reply?.error === "expired_token" || reply?.error === "invalid_grant") return fail(expired);
      if (reply?.error === "slow_down") every += 5;
      if (now() >= expiresAt) return fail(expired);
    }
  }

  /** Start pairing with an address. Resolves once the code shows or the request failed; the poll goes on by itself.
   *  Nothing is saved before the owner approves. */
  async function add(text) {
    cancel();
    const { origin, error } = parseAddress(text);
    const typed = String(text ?? "").trim();
    if (error) { show({ phase: "failed", address: typed, message: error }); return state(); }
    const address = addressOf(origin);
    const mine = new AbortController();
    attempt = mine;
    const fail = (message) => { if (attempt === mine) attempt = null; if (!mine.signal.aborted) show({ phase: "failed", address, message }); };
    const done = () => state();
    const url = new URL(origin), own = new URL(localOrigin);
    if (origin === localOrigin || (url.port === own.port && isLoopbackHost(url.hostname) && isLoopbackHost(own.hostname))) {
      fail("That is this Mac. It is already in the list."); return done();
    }
    if (!crypt.available()) { fail("The Keychain is not available, so the app cannot keep this server's key."); return done(); }
    show({ phase: "starting", address });
    const up = await isAgentnet(origin);
    if (mine.signal.aborted) return done();
    if (!up) { fail(`No agentnet server answers at ${address}.`); return done(); }
    let res, start;
    try {
      res = await post(origin, "/v1/pair/start", { name: device }, mine.signal);
      start = await res.json().catch(() => null);
    } catch { fail(`No agentnet server answers at ${address}.`); return done(); }
    if (mine.signal.aborted) return done();
    if (res.status === 429) { fail("Too many pairing requests. Try again in a minute."); return done(); }
    if (res.status === 404) { fail("That agentnet is too old to pair. Update it first."); return done(); }
    if (!res.ok || !start?.device_code || !start?.user_code) { fail(`That server did not give a code (HTTP ${res.status}).`); return done(); }
    const expiresAt = now() + (Number(start.expires_in) || 600) * 1000;
    show({ phase: "code", address, code: String(start.user_code), expiresAt });
    polling = poll(origin, start, expiresAt, mine.signal, fail);
    return done();
  }

  const pairAgain = (id) => { const s = find(id); return s ? add(s.origin) : Promise.resolve(state()); };

  function revoke(id) {
    const s = find(id);
    if (!s?.token) return;
    delete s.token;
    tokens.delete(id);
    save();
    emit();
  }

  /** Does the server still take this app's token: "ok", "revoked", "nokey" (the saved key cannot be read) or
   *  "unreachable". A revoked token is dropped here. */
  async function check(id = data.active) {
    const s = find(id);
    if (!s) return "ok";
    if (!s.token) return "revoked";
    const t = token(id);
    if (!t) return "nokey";
    let res, list;
    try {
      res = await fetch(`${s.origin}/api/v1/pair/devices`, { headers: { authorization: `Bearer ${t}` }, signal: AbortSignal.timeout(ASK_MS), redirect: "error" });
      list = res.ok ? (await res.json()).devices : null;
    } catch { return "unreachable"; }
    // a server that lets this machine in without a token still lists who is paired
    const gone = res.status === 401 || (Array.isArray(list) && !!s.deviceId && !list.some((d) => d.id === s.deviceId));
    if (gone) {
      // a pairing since this question went out has a new token: leave it
      if (token(id) !== t) return "ok";
      revoke(id);
      return "revoked";
    }
    return res.ok ? "ok" : "unreachable";
  }

  return {
    activeId, active, activeOrigin, add, bearerFor, cancel, check, find, pairAgain, refresh, remove, state, switchTo,
    /** the running poll, for tests */
    settled: () => polling,
  };
}

/** The page's controls. Only this Mac's pages and the shown server's may call them; the answer never holds a token. */
function serveServers({ ipcMain, servers, localOrigin }) {
  const allowed = (url) => sameOrigin(url, localOrigin) || sameOrigin(url, servers.activeOrigin());
  ipcMain.handle(CHANNEL, async (e, action, arg) => {
    if (!allowed(e.senderFrame?.url ?? "")) throw new Error("not allowed");
    if (action === "state") { void servers.refresh(); return servers.state(); }
    if (action === "add") return servers.add(String(arg ?? ""));
    if (action === "cancel") servers.cancel();
    else if (action === "switch") servers.switchTo(String(arg));
    else if (action === "remove") servers.remove(String(arg));
    else throw new Error("unknown action");
    return servers.state();
  });
  return { allowed };
}

module.exports = { CHANGED, CHANNEL, LOCAL, addressOf, createServers, nameOf, parseAddress, readList, serveServers };
