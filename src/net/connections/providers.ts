// Provider connections: the owner connects a provider's own CLI from the Connections page. What each provider offers comes
// from the runtime registry (`Runtime.connect`, runtime/connect.ts); this file runs it: the status command, a device-code login that lives
// in memory, an API key written to a 0600 file, and the disconnect. The secret stays in the account folder (accounts/<dir>/, 0700): no
// answer, event, log or error holds a key, a token or a path of one. The device code is one-time and is shown on purpose.
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { logEvent } from "../../core/logger";
import { catchOpen, connectProviders, KIND_ALIAS, plain, openUrl, tryOpenUrl, type PsReader, resolveRuntime, type Connect, type OpenCatch, type UrlOpener, type ConnectKind, type ConnectMethod, type ConnectStatus, type Mark } from "../../runtime";
import { ownKeys } from "./store";
import { ConnectionError } from "./types";
import { AccountError, agentsOn, checkAccountId, listAccounts, removeAccount } from "../accounts";
import { guardOf, windowLabel } from "../providerUsage";
import { alreadyAdded, sameAs } from "../../runtime/accountWho";

/** `starting`: the CLI runs, no code yet. `waiting`: the code is shown. `done`: signed in. `failed`, `cancelled`, `timeout`: ended. */
export type LoginState = "starting" | "waiting" | "waiting-choice" | "done" | "failed" | "cancelled" | "timeout";
/** `opened`: for a browser sign-in, whether the server opened `url` in the default browser (null: not tried yet). */
/** How a running sign-in works. `oauth-browser` is the local-browser sign-in of a paste-code description (no method of its own). */
export type LoginMethod = ConnectKind | "oauth-browser";
export interface LoginView { id: string; method: LoginMethod; state: LoginState; url: string | null; code: string | null; expiresAt: number | null; reason: string | null; opened: boolean | null; clientOpens: boolean; needsCode: boolean; choices: { n: number; label: string }[] | null; noun: string | null; note: string | null }
/** `disconnect`: false hides the Disconnect button. `install`: how to get the program, only while it is missing. `mark`: the maker's mark of the runtime, if it has one. */
export interface ProviderView { kind: string; label: string; method: ConnectMethod; localBrowser: boolean; /** the hint of the local-browser start; null: none */ localBrowserHint: string | null; methods: ConnectMethod[]; status: ConnectStatus; login: LoginView | null; disconnect: boolean; install: { command: string; url: string } | null; mark: Mark | null; multiAccount?: boolean; /** the provider keeps pasted-token accounts: the page lists them under the row; `setupHint` prints the token */ tokenAccounts: { setupHint: string; hint?: string } | null }

const CHECK_MS = 3_000, LIST_MS = 800, SHOW_MS = 12_000, DEFAULT_MIN = 15, BROWSER_MIN = 10;
let showClock = { now: Date.now, sleep: (ms: number) => Bun.sleep(ms) };
const dirOf = (c: Connect): string => c.home();
const find = (kind: string): Connect => {
  const c = connectProviders().find((x) => x.kind === kind);
  if (!c) throw new ConnectionError(`no provider ${kind.slice(0, 40)}`, 404);
  return c;
};
const keys = new WeakMap<Connect, string>();
const keyOf = (c: Connect): string => keys.get(c) ?? c.kind;
const scoped = (kind: string, value: unknown): Connect => {
  const c = find(kind); let id: string;
  try { id = value === undefined ? "main" : checkAccountId(kind, value); }
  catch (e) { if (e instanceof AccountError) throw new ConnectionError(e.message, e.status); throw e; }
  if (id === "main") return c;
  if (!c.multiAccount) throw new ConnectionError("this provider has one account", 422);
  const bound: Connect = { ...c, home: () => c.home(id), remember: c.remember ? (home) => c.remember!(home, id) : undefined };
  keys.set(bound, `${kind}:${id}`);
  return bound;
};
const loginFiles = (c: Connect): string[] => (c.logout?.files ?? []).filter((f) => existsSync(join(dirOf(c), f)));
const hasFile = (c: Connect) => (rel: string) => existsSync(join(dirOf(c), rel));

/** Run a command with a time limit in its own process group. Output (stdout then stderr) is read whole. Null exit: it hung or did not start. */
async function run(argv: string[], env: Record<string, string>): Promise<{ out: string; exit: number | null }> {
  try {
    const p = Bun.spawn(argv, { env: { ...(process.env as Record<string, string>), ...env }, detached: true, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const t = setTimeout(() => { try { process.kill(-p.pid, "SIGKILL"); } catch { /* gone */ } }, CHECK_MS);
    const [o, e] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]), out = o + e; // a CLI may print its status on stderr
    const exit = await p.exited; clearTimeout(t);
    return { out, exit: p.signalCode ? null : exit };
  } catch { return { out: "", exit: null }; }
}

/** The program a start of this provider runs (its Command.bin), when the service cannot find it: a path that does not exist, or a name not on PATH. */
export function missingProgram(kind: string, env: Record<string, string | undefined> = process.env): string | null {
  let bin: string;
  try { bin = resolveRuntime({ provider: kind }).cmd.bin(env); }
  catch { const p = connectProviders().find((x) => x.kind === kind)?.program; if (!p) return null; bin = p; } // no Runtime yet: the row's own program
  return (bin.includes("/") ? existsSync(bin) : Bun.which(bin, { PATH: env.PATH ?? "" }) != null) ? null : bin;
}
/** The status of one provider now: its command, or its files, plus the program it starts when that is missing. */
export async function statusOf(c: Connect): Promise<ConnectStatus> {
  const s = await signInOf(c), missing = missingProgram(c.kind);
  const full = missing ? { ...s, missing } : s;
  signedIn.set(keyOf(c), { connected: s.connected, at: Date.now() });
  lastStatus.set(keyOf(c), { status: full, at: Date.now() });
  return full;
}
/** The last sign-in answer of each provider, for readers that cannot wait for the CLI (the usage gauges). */
const signedIn = new Map<string, { connected: boolean | null; at: number }>(), asking = new Set<string>();
/** The last full status of each provider with its time: the list shows it when a provider answers late. */
const lastStatus = new Map<string, { status: ConnectStatus; at: number }>(), pending = new Map<string, Promise<ConnectStatus>>();
/** One status run per provider at a time: a second caller shares the run that goes on. */
const askOnce = (c: Connect): Promise<ConnectStatus> => {
  let p = pending.get(c.kind);
  if (!p) { p = statusOf(c).finally(() => pending.delete(c.kind)); pending.set(c.kind, p); }
  return p;
};
export const SIGNIN_TTL_MS = 5 * 60_000;
/** The last known sign-in of a provider (null: never asked, or the ask failed). An old or missing answer starts a new check in the background (`ask` false: no check, only the kept answer). */
export function lastSignIn(kind: string, now = Date.now(), ask = true, id = "main"): boolean | null {
  const key = id === "main" ? kind : `${kind}:${id}`;
  const e = signedIn.get(key), c = connectProviders().find((x) => x.kind === kind);
  if (ask && c && (!e || now - e.at > SIGNIN_TTL_MS) && !asking.has(key)) { asking.add(key); void statusOf(id === "main" ? c : scoped(kind, id)).catch(() => null).finally(() => asking.delete(key)); }
  return e?.connected ?? null;
}
export async function refreshProviderSignIns(kind: string, ids: string[]): Promise<void> {
  const c = find(kind); if (!c.multiAccount) return;
  await Promise.all(ids.map((id) => statusOf(scoped(kind, id)).catch(() => null)));
}
export const _resetSignIn = (): void => { signedIn.clear(); asking.clear(); lastStatus.clear(); pending.clear(); };
/** The sign-in alone: its command, or its files. A failure to ask is `connected: null`. */
async function signInOf(c: Connect): Promise<ConnectStatus> {
  const d = dirOf(c), env = c.env(d);
  if (keyOf(c) !== c.kind && !existsSync(d)) return { connected: false, account: null }; // no such account: its CLI would make the folder
  if (!c.status.argv) return c.status.parse("", 0, d, hasFile(c));
  if (!c.program && !existsSync(d)) return { connected: false, account: null }; // nothing was ever connected: no need to start the program (a row with its own program keeps its login elsewhere)
  const r = await run(c.status.argv(process.env), env);
  return c.status.parse(r.out, r.exit, d, hasFile(c));
}

/** Who an account is signed in as (Connect.who), asked now; null: signed out, or the provider cannot tell. */
async function whoOf(c: Connect): Promise<string | null> {
  const d = dirOf(c);
  if (!c.who || !existsSync(d)) return null;
  const r = c.status.argv ? await run(c.status.argv(process.env), c.env(d)) : { out: "", exit: 0 };
  return c.status.parse(r.out, r.exit, d, hasFile(c)).connected ? c.who(r.out, d) : null;
}
/** Every account of the provider with its mark, `main` too. */
const marksOf = (c: Connect): Promise<(readonly [string, string | null])[]> =>
  Promise.all([...new Set(["main", ...listAccounts(c.kind).map((a) => a.id)])].map(async (id) => [id, await whoOf(scoped(c.kind, id)).catch(() => null)] as const));
const idOf = (c: Connect): string => (keyOf(c) === c.kind ? "main" : keyOf(c).slice(c.kind.length + 1));
/** The folder says signed in: the login ends as done. A new account that another one already signs in to is taken away again and the login fails with
 *  that name. The end of the CLI and a poll of the page may both come here: one run for each login. */
const settling = new WeakMap<Login, Promise<void>>();
function settle(l: Login, c: Connect): Promise<void> {
  const had = settling.get(l); if (had) return had;
  const p = (async () => {
    const marks = c.multiAccount && c.who && l.made ? await marksOf(c) : [], id = idOf(c), twin = sameAs(id, marks.find(([x]) => x === id)?.[1], marks);
    if (!live(l)) return;
    if (!twin) return endLogin(l, "done", null);
    killLogin(l); // the CLI first: it may still write its login
    if (c.logout?.argv) await run(c.logout.argv(process.env), c.env(dirOf(c)));
    for (const f of c.logout?.files ?? []) rmSync(join(dirOf(c), f), { force: true });
    endLogin(l, "failed", alreadyAdded(twin));
  })();
  settling.set(l, p); return p;
}

// ---------- device-code logins: one per provider, in memory ----------
interface Login { id: string; kind: string; /** this sign-in made the account folder: the files it put there itself (no login); null: the folder was there */ made: string[] | null; /** runs once when the sign-in ended without a login */ drop: (() => void) | null; method: LoginMethod; state: LoginState; url: string | null; code: string | null; expiresAt: number | null; reason: string | null; opened: boolean | null; clientOpens: boolean; needsCode: boolean; codeSent: boolean; secret: string | null; handledTo: number; autoPicks: number; maxChoice: number; noun: string | null; choices: { n: number; label: string }[] | null; refused: string | null; stdin: { write(s: string): unknown; flush(): unknown; end(): unknown } | null; pid: number | null; timer: ReturnType<typeof setTimeout> | null; grab: OpenCatch | null }
const logins = new Map<string, Login>();
let counter = 0;
const viewOf = (l: Login): LoginView => ({ id: l.id, method: l.method, state: l.state, url: l.url, code: l.code, expiresAt: l.expiresAt, reason: l.reason, opened: l.opened, clientOpens: l.clientOpens, needsCode: l.needsCode && !l.codeSent, choices: l.state === "waiting-choice" ? l.choices : null, noun: l.state === "waiting-choice" ? l.noun : null, note: live(l) ? l.refused : null });
const live = (l: Login) => l.state === "starting" || l.state === "waiting" || l.state === "waiting-choice";

/** The account folder, 0700, and the record of where a spawn finds the login (the adapter's `remember`). Returns the folder. */
function ensureHome(c: Connect): string {
  const d = dirOf(c);
  if (!c.sharedHome) { mkdirSync(d, { recursive: true, mode: 0o700 }); chmodSync(d, 0o700); }
  c.remember?.(d);
  return d;
}

function killLogin(l: Login): void {
  l.grab?.remove(); l.grab = null;
  if (l.timer) { clearTimeout(l.timer); l.timer = null; }
  if (l.pid !== null) { try { process.kill(-l.pid, "SIGTERM"); } catch { /* gone */ } l.pid = null; }
}
function endLogin(l: Login, state: LoginState, reason: string | null): void {
  if (!live(l)) return;
  killLogin(l); l.state = state; l.reason = reason;
  if (state !== "done") l.drop?.(); l.drop = null;
  logEvent(state === "done" ? "info" : "warn", "provider login ended", { id: l.id, state });
}

/** An account folder that a sign-in made itself goes when that sign-in ends without a login: a cancel, a failure or the time limit leaves no row. */
function dropFolder(c: Connect, made: string[] | null): void {
  if (made && keyOf(c) !== c.kind && loginFiles(c).every((f) => made.includes(f))) rmSync(dirOf(c), { recursive: true, force: true });
}
/** A cancel that comes while a start still asks for the status: the start sees the count move and stops. */
const cancels = new Map<string, number>();

let opener: UrlOpener = openUrl;
let psReader: PsReader | undefined;
/** For tests: the process list reader. Call with no argument to restore `ps`. */
export function _setPs(f?: PsReader): void { psReader = f; }
export function _setShowClock(clock?: { now?: () => number; sleep?: (ms: number) => Promise<void> }): void {
  showClock = { now: clock?.now ?? Date.now, sleep: clock?.sleep ?? ((ms) => Bun.sleep(ms)) };
}
/** For tests: the function that opens a link. Call with no argument to restore the OS default. */
export function _setOpener(f?: UrlOpener): void { opener = f ?? openUrl; }
/** The sign-in link of a browser sign-in is known: show it, start the wait, and open it once with the OS default handler. */
function browserLink(l: Login, url: string): void {
  if (l.state !== "starting" || l.url) return;
  l.url = url; l.state = "waiting"; l.expiresAt = Date.now() + BROWSER_MIN * 60_000;
  l.timer = setTimeout(() => endLogin(l, "timeout", "the sign-in took too long"), BROWSER_MIN * 60_000);
  if (l.clientOpens) { logEvent("info", "provider link open", { provider: l.kind, tried: false, reason: "the page opens the link", code: null, ms: 0 }); return; }
  void tryOpenUrl(url, opener, psReader).then((r) => {
    l.opened = r.ok;
    logEvent("info", "provider link open", { provider: l.kind, tried: r.tried, ...(r.reason ? { reason: r.reason } : {}), code: r.code, ms: r.ms });
  }, () => { l.opened = false; });
}

/** A sign-in that runs a command: `device-code` reads a link and a code from its screen; `oauth-browser` reads the sign-in link from the CLI and the server opens it (browserLink). */
async function startDevice(c: Connect, method: "device-code" | "oauth-browser" | "paste-code" = "device-code", clientOpens = false): Promise<LoginView> {
  const argv = method === "device-code" ? c.device?.argv : method === "paste-code" ? c.paste?.argv : c.paste?.localBrowser?.argv;
  if (!argv) throw new ConnectionError(method === "device-code" ? `${c.label} has no device-code sign-in` : `${c.label}: ${method} is not built yet`, method === "device-code" ? 422 : 501);
  // the CLI clears the login of its folder when a new sign-in starts (seen live), so a connected account is never signed in over
  const key = keyOf(c), seen = cancels.get(key);
  if ((await statusOf(c)).connected === true) throw new ConnectionError(key !== c.kind ? `The account ${key.slice(c.kind.length + 1)} is signed in already. Remove it first, or give another name` : `${c.label} is connected already. ${c.multiAccount ? "To add an account, give another name" : "Disconnect it first"}`, 409);
  if (cancels.get(key) !== seen) throw new ConnectionError("the sign-in was cancelled", 409);
  const old = logins.get(keyOf(c));
  if (old && live(old)) endLogin(old, "cancelled", "a new sign-in started");
  const d = dirOf(c), fresh = !existsSync(d);
  ensureHome(c);
  const made = fresh ? loginFiles(c) : old?.made ?? null;
  const l: Login = { id: `l${++counter}-${Date.now().toString(36)}`, kind: c.kind, made, drop: () => dropFolder(c, made), method, state: "starting", url: null, code: null, expiresAt: null, reason: null, opened: null, clientOpens, needsCode: method === "paste-code", codeSent: false, secret: null, handledTo: 0, autoPicks: 0, maxChoice: 0, noun: null, choices: null, refused: null, stdin: null, pid: null, timer: null, grab: method !== "device-code" ? catchOpen() : null };
  logins.set(keyOf(c), l);
  let p: ReturnType<typeof Bun.spawn>;
  try { p = Bun.spawn(argv(process.env), { env: { ...(process.env as Record<string, string>), ...c.env(d), NO_COLOR: "1", ...(l.grab ? { PATH: l.grab.path(process.env.PATH) } : {}) }, detached: true, stdin: method === "paste-code" ? "pipe" : "ignore", stdout: "pipe", stderr: "pipe" }); }
  catch { endLogin(l, "failed", `${c.label} could not be started`); return viewOf(l); }
  l.pid = p.pid;
  if (method === "paste-code") l.stdin = (p as unknown as { stdin: Login["stdin"] }).stdin;
  let screen = "", total = 0;
  const read = async (s: ReadableStream<Uint8Array> | null | undefined) => {
    if (!s) return;
    const dec = new TextDecoder();
    for await (const chunk of s as unknown as AsyncIterable<Uint8Array>) {
      const text = dec.decode(chunk); total += text.length;
      screen = (screen + text).slice(-20_000);
      if (method === "paste-code") afterCode(l, c, screen, total);
      if (l.state === "starting" && method === "device-code") {
        const got = c.device!.parse(screen);
        if (got) { l.url = got.url; l.code = got.code; l.expiresAt = Date.now() + (got.minutes ?? DEFAULT_MIN) * 60_000; l.state = "waiting"; l.timer = setTimeout(() => endLogin(l, "timeout", "the code expired"), l.expiresAt - Date.now()); }
      }
      if (l.state === "starting" && method === "paste-code") {
        const u = c.paste!.parse(screen);
        if (u) { l.url = u; l.state = "waiting"; l.expiresAt = Date.now() + BROWSER_MIN * 60_000; l.timer = setTimeout(() => endLogin(l, "timeout", "the sign-in took too long"), BROWSER_MIN * 60_000); }
      }
      if (l.state === "starting" && method === "oauth-browser") { const u = c.paste?.localBrowser?.parse?.(screen) ?? null; if (u) browserLink(l, u); }
    }
  };
  void read(p.stdout as ReadableStream<Uint8Array>); void read(p.stderr as ReadableStream<Uint8Array>);
  // The CLI ends when the owner finishes in the browser (exit 0), or when it fails. The account folder says which.
  void p.exited.then(async (code) => {
    l.pid = null;
    if (!live(l)) return;
    const s = await statusOf(c);
    if (settling.has(l)) return; // a poll saw the login first
    try { l.stdin?.end(); } catch { /* closed */ } // stdin stays open until the CLI exits: it may ask more after the code
    const why = method === "paste-code" ? l.refused ?? lastLine(screen, l.secret) : null; // the CLI's own last line, with the code removed
    l.secret = null;
    if (s.connected) await settle(l, c); else endLogin(l, "failed", why ?? (code === 0 ? "the sign-in ended without a login" : `${c.label} ended the sign-in`));
  });
  const until = showClock.now() + SHOW_MS; // the first answer carries the code, or the sign-in link
  while (l.state === "starting" && showClock.now() < until) {
    const u = method === "oauth-browser" ? l.grab?.url() : null; // a CLI with no parse: the link it passed to `open`
    if (u) browserLink(l, u); else await showClock.sleep(100);
  }
  if (l.state === "starting") endLogin(l, "failed", `${c.label} printed no ${method === "device-code" ? "code" : "sign-in link"} in ${SHOW_MS / 1000} seconds`);
  logEvent("info", "provider login started", { kind: c.kind, method, state: l.state });
  return viewOf(l);
}

// ---------- api key ----------
/** The key from the owner's words (`key`) or from a variable of the owner's env file (`from: "env"`, only the variable name is said). */
function keyFrom(c: Connect, b: Record<string, unknown>): string {
  const k = c.key!, from = b.from;
  if (from !== undefined && from !== "env") throw new ConnectionError("from must be env, or send the key", 422);
  const name = from === "env" ? (typeof b.env === "string" && /^[A-Z][A-Z0-9_]{0,63}$/.test(b.env) ? b.env : k.env) : null;
  const had = from === "env" ? ownKeys()[name!] : b.key;
  if (from === "env" && !had) throw new ConnectionError(`your env file does not set ${name}`, 422);
  const v = typeof had === "string" ? had.trim() : "";
  if (!k.accept(v)) throw new ConnectionError("the key must be 8 to 4096 letters, digits or signs, with no spaces", 422);
  return v;
}
function writeKey(c: Connect, key: string): void {
  const d = ensureHome(c), file = join(d, c.key!.file), tmp = `${file}.tmp`;
  writeFileSync(tmp, key, { mode: 0o600 }); chmodSync(tmp, 0o600); renameSync(tmp, file);
}

// ---------- an endpoint (base URL, model, key) ----------
/** Is this URL one the owner may point a provider at: https, or http on this machine? */
export function endpointUrl(u: unknown): string | null {
  if (typeof u !== "string" || u.length > 500) return null;
  try { const x = new URL(u.trim()); return x.protocol === "https:" || (x.protocol === "http:" && (x.hostname === "127.0.0.1" || x.hostname === "localhost")) ? x.toString().replace(/\/$/, "") : null; } catch { return null; }
}
/** Check the endpoint, let the runtime store it, and write the key, if there is one, to the account folder (0600). */
function writeEndpoint(c: Connect, b: Record<string, unknown>): void {
  const baseUrl = endpointUrl(b.baseUrl), model = typeof b.model === "string" ? b.model.trim() : "";
  if (!baseUrl) throw new ConnectionError("the base URL must start with https:// (or http://127.0.0.1 or http://localhost)", 422);
  if (!/^[\x21-\x7e]{1,200}$/.test(model)) throw new ConnectionError("the model id must be 1 to 200 letters, digits or signs, with no spaces", 422);
  if (!c.endpoint) throw new ConnectionError(`${c.label} has no endpoint method`, 422);
  const key = typeof b.key === "string" && b.key.trim() ? keyFrom(c, { key: b.key }) : null;
  c.endpoint.write({ baseUrl, model, key: null });
  if (key) writeKey(c, key);
}

// ---------- the API ----------
/** Every provider the page may connect, with its status. A provider that takes over LIST_MS answers with its last status (or unknown); its run goes on and fills the cache. */
export async function listProviders(): Promise<ProviderView[]> {
  return Promise.all(connectProviders().map(async (c) => {
    const run = askOnce(c); run.catch(() => null); // a late run that fails has no reader
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((r) => { timer = setTimeout(() => r(null), LIST_MS); });
    const got = await Promise.race([run, late]).catch(() => null);
    clearTimeout(timer);
    if (got) return viewOfProvider(c, got);
    const missing = missingProgram(c.kind), last = lastStatus.get(c.kind)?.status ?? { connected: null, account: null };
    const { missing: _old, ...rest } = last;
    return viewOfProvider(c, missing ? { ...rest, missing } : rest);
  }));
}
/** The named sign-ins and each account's own status and usage. */
export async function providerAccounts(kind: string) {
  const c = find(kind);
  if (!c.multiAccount) throw new ConnectionError("this provider has one account", 422);
  const accounts = listAccounts(kind).filter((a) => { const l = a.id === "main" ? null : logins.get(`${kind}:${a.id}`); return !(l?.made && live(l)); }); // a new account is a row once it is signed in
  const main = await statusOf(c);
  if (!accounts.some((a) => a.id === "main") && main.connected) accounts.unshift({ id: "main", provider: kind, kind: "oauth", added: 0, agents: agentsOn(kind, "main").length, login: "normal" });
  const rt = resolveRuntime({ provider: kind });
  await rt.refreshAccount?.(accounts.map((a) => a.id)).catch(() => {});
  const marks = accounts.length > 1 ? await marksOf(c) : [];
  return Promise.all(accounts.map(async (a) => {
    const twin = sameAs(a.id, marks.find(([x]) => x === a.id)?.[1], marks);
    const status = a.id === "main" ? main : await statusOf(scoped(kind, a.id));
    const now = Date.now(), reading = rt.account?.(now / 1000, a.id, true) ?? { plan: null, readAt: null, reason: null, windows: [] };
    const usage = { plan: reading.plan, readAt: reading.readAt === null ? null : reading.readAt * 1000, stopped: guardOf(rt, reading.windows, now).reason, ...(reading.reason ? { unread: reading.reason } : {}), windows: reading.windows.map((w) => ({ kind: windowLabel(w), hours: w.hours, pct: w.pct, resetsAt: w.resetsAt === null ? null : w.resetsAt * 1000 })) };
    return { ...a, removable: !(a.id === "main" && pinned(c)), connected: status.connected, signedIn: status.connected, label: status.account, ...(twin ? { sameAs: twin } : {}), usage };
  }));
}
export async function removeProviderAccount(kind: string, id: string): Promise<void> {
  const c = scoped(kind, id);
  if (!c.multiAccount) throw new ConnectionError("this provider has one account", 422);
  if (pinned(c)) throw new ConnectionError(`${c.label}: the main account stays, all its agents use this sign-in`, 409);
  const on = agentsOn(kind, id);
  if (on.length) throw new ConnectionError(`account ${id} is in use by ${on.join(", ")}; despawn them first`, 409);
  await disconnectProvider(kind, id);
  if (id !== "main") await removeAccount(kind, id);
}
const markOf = (kind: string): Mark | null => { try { return resolveRuntime({ provider: kind }).mark ?? null; } catch { return null; } };
const tokenAccountsOf = (kind: string): { setupHint: string; hint?: string } | null => { try { const a = resolveRuntime({ provider: kind }).tokenAccounts; return a ? { setupHint: a.setupHint, ...(a.signin ? { hint: a.signin.hint } : {}) } : null; } catch { return null; } };
const viewOfProvider = (c: Connect, status: ConnectStatus): ProviderView => {
  const l = logins.get(keyOf(c));
  return { kind: c.kind, label: c.label, method: c.method, localBrowser: !!c.paste?.localBrowser, localBrowserHint: c.paste?.localBrowser?.hint ?? null, methods: [c.method], status, login: l ? viewOf(l) : null, disconnect: c.disconnect !== false, install: status.missing && c.install ? c.install : null, mark: markOf(c.kind), tokenAccounts: tokenAccountsOf(c.kind), ...(c.multiAccount ? { multiAccount: true } : {}) };
};

/** Start a method. `device-code`: the answer has the link and the code. `key`: the key is written and the answer has the status. */
export async function startProvider(kind: string, body: Record<string, unknown>): Promise<ProviderView> {
  const c = scoped(kind, body.account), asked: string = typeof body.method === "string" ? body.method : c.method.kind, method: string = (KIND_ALIAS as Record<string, string | undefined>)[asked] ?? asked;
  // the one declared method, or the local browser of a paste-code description (the page offers it to a viewer on this machine)
  if (method !== c.method.kind && !(method === "oauth-browser" && c.paste?.localBrowser)) throw new ConnectionError(`${c.label} has no method ${String(asked).slice(0, 40)}`, 422);
  if (method === "device-code" || method === "oauth-browser" || method === "paste-code") await startDevice(c, method, body.clientOpens === true);
  else if (method === "endpoint") { writeEndpoint(c, body); logEvent("info", "provider endpoint set", { kind: c.kind }); }
  else if (method === "key") { writeKey(c, keyFrom(c, body)); logEvent("info", "provider key set", { kind: c.kind, ...(body.from ? { from: "env" } : {}) }); }
  else throw new ConnectionError(`${c.label}: ${String(method)} is not built yet`, 501);
  return viewOfProvider(c, await statusOf(c));
}

/** The last line of the CLI's screen, for a reason: ANSI removed, the pasted code and the long key-like words cut out, 200 characters at most. */
export function lastLine(screen: string, secret: string | null): string | null {
  let t = plain(screen).split("\n").map((x) => x.trim()).filter(Boolean).pop() ?? "";
  if (secret) t = t.split(secret).join("…");
  t = t.replace(/\b[A-Za-z0-9_\-./~+=]{24,}\b/g, "…").replace(/https?:\/\/\S+/g, "…");
  return t ? t.slice(0, 200) : null;
}
/** A line of the CLI's screen as a short reason: control signs, the pasted code and long key-like words cut out. */
const cleanLine = (t: string, secret: string | null): string => {
  let x = plain(t).trim();
  if (secret) x = x.split(secret).join("…");
  return x.replace(/\b[A-Za-z0-9_\-./~+=]{24,}\b/g, "…").replace(/https?:\/\/\S+/g, "…").slice(0, 200);
};
const writeLine = (l: Login, s: string): boolean => { try { l.stdin?.write(`${s}\n`); l.stdin?.flush(); return !!l.stdin; } catch { return false; } };
/** After the code: read what the CLI asks next, by the rules the provider gives as data (Connect.paste.prompts). A one-option prompt is answered
 *  by itself (3 tries at most); a many-option prompt waits for the owner's pick. Neither the choice text nor the code is logged. */
function afterCode(l: Login, c: Connect, screen: string, total: number): void {
  const pr = c.paste?.prompts;
  if (!pr || !l.codeSent || !live(l) || l.state === "waiting-choice") return;
  const from = total - screen.length, start = Math.max(0, l.handledTo - from), tail = screen.slice(start);
  const rf = pr.refused.exec(tail); if (rf) l.refused = cleanLine(rf[1] ?? rf[0], l.secret);
  const m = pr.choice.exec(tail); if (!m) return;
  l.handledTo = from + start + m.index + m[0].length;
  const max = Number(m[1]) || 0, shown = pr.choices(screen.slice(0, start + m.index)).filter((x) => x.n >= 1 && x.n <= max);
  if (max === 1 && l.autoPicks < 3) { l.autoPicks++; if (writeLine(l, "1")) logEvent("info", "provider choice auto", { kind: c.kind, size: "1" }); return; }
  // N is the number in the prompt. Only a parse that found exactly 1..N is trusted; any other result shows all N, named by the provider's noun
  const whole = shown.length === max && shown.every((x, i) => x.n === i + 1);
  l.maxChoice = max; l.noun = pr.noun; l.choices = whole ? shown : Array.from({ length: Math.min(max, 20) }, (_, i) => ({ n: i + 1, label: `${pr.noun} ${i + 1}` }));
  l.state = "waiting-choice";
}
/** The owner's pick of a many-option prompt: one write for each prompt. n is a whole number from 1 to the highest option. */
export async function sendChoice(kind: string, body: Record<string, unknown>): Promise<ProviderView> {
  const c = scoped(kind, body.account), l = logins.get(keyOf(c));
  if (!l || !live(l) || l.state !== "waiting-choice") throw new ConnectionError(`${c.label} has no choice that waits for an answer`, 409);
  const n = body.n;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > l.maxChoice) throw new ConnectionError(`n must be a whole number from 1 to ${l.maxChoice}`, 422);
  l.state = "waiting"; l.choices = null;
  if (!writeLine(l, String(n))) endLogin(l, "failed", `${c.label} did not take the answer`);
  logEvent("info", "provider choice sent", { kind: c.kind });
  return viewOfProvider(c, await statusOf(c));
}
const sizeBucket = (n: number): string => (n <= 64 ? "1-64" : n <= 512 ? "65-512" : "513+");
/** The one write of the pasted code to the CLI's stdin. Once for each login (a second call: 409). The code is never logged or shown: only its size bucket. */
export async function sendCode(kind: string, body: Record<string, unknown>): Promise<ProviderView> {
  const c = scoped(kind, body.account), l = logins.get(keyOf(c));
  if (!l || !live(l) || l.method !== "paste-code" || !l.stdin) throw new ConnectionError(`${c.label} has no sign-in that waits for a code`, 409);
  if (l.codeSent) throw new ConnectionError("the code was sent already. Start the sign-in again for a new code", 409);
  const code = typeof body.code === "string" ? body.code.trim() : "";
  if (!code || code.length > 4096) throw new ConnectionError("the code must be 1 to 4096 characters", 422);
  if (/[\r\n]/.test(code)) throw new ConnectionError("the code must be one line", 422);
  l.codeSent = true; l.secret = code;
  try { l.stdin.write(`${code}\n`); l.stdin.flush(); } catch { endLogin(l, "failed", `${c.label} did not take the code`); }
  logEvent("info", "provider code sent", { kind: c.kind, size: sizeBucket(code.length) });
  return viewOfProvider(c, await statusOf(c));
}

/** Read the state again: a login that waits ends as `done` when the account folder says signed in. Safe to call every few seconds. */
export async function finishProvider(kind: string, account?: unknown): Promise<ProviderView> {
  const c = scoped(kind, account), status = await statusOf(c), l = logins.get(keyOf(c));
  if (l && live(l) && status.connected) { await settle(l, c); if (l.state !== "done") return viewOfProvider(c, await statusOf(c)); }
  return viewOfProvider(c, status);
}

/** Cancel a login that runs, remove the secret files of the account folder, and ask the CLI to sign out. */
/** Is this the sign-in that every agent of the provider uses, which agentnet may not sign out? */
const pinned = (c: Connect): boolean => c.disconnect === false && keyOf(c) === c.kind;
/** Stop the sign-in that runs. A login that is there stays, whatever the last status said; only a folder that this sign-in made, with no login in it, goes. */
export async function cancelProvider(kind: string, account?: unknown): Promise<ProviderView> {
  const c = scoped(kind, account), key = keyOf(c), l = logins.get(key);
  cancels.set(key, (cancels.get(key) ?? 0) + 1);
  if (l) endLogin(l, "cancelled", "cancelled");
  logins.delete(key);
  return viewOfProvider(c, await statusOf(c));
}
export async function disconnectProvider(kind: string, account?: unknown): Promise<ProviderView> {
  if (pinned(scoped(kind, account))) return cancelProvider(kind, account); // a page from before `cancel` sends this for Cancel
  const c = scoped(kind, account), l = logins.get(keyOf(c)), d = dirOf(c);
  if (l && live(l)) endLogin(l, "cancelled", "disconnected");
  logins.delete(keyOf(c));
  if (c.logout?.argv && existsSync(d)) await run(c.logout.argv(process.env), c.env(d));
  for (const f of c.logout?.files ?? []) rmSync(join(d, f), { force: true });
  logEvent("info", "provider disconnected", { kind: c.kind });
  return viewOfProvider(c, await statusOf(c));
}

// A login's program runs in its own process group: when the server ends, so does it.
process.once("exit", () => { for (const l of logins.values()) if (l.pid !== null) { try { process.kill(-l.pid, "SIGTERM"); } catch { /* gone */ } } });
/** For tests and for a server stop: end every login that runs. */
export function stopLogins(): void { for (const l of logins.values()) if (live(l)) endLogin(l, "cancelled", "stopped"); logins.clear(); }
