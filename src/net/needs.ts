// Needs and provider status on one agent: {kind, what, why, action, button}, in its snapshot (NeedChanged in store.ts).
// Three kinds now. claude-sign-in: Claude Code has no valid sign-in in this agent's own config. mcp-sign-in: a server that its setup or its repo
// names wants one. connection-sign-in: a connection that its setup names waits for the owner's sign-in (connections/). A row says which account or server and what to do; the words come from the kind alone. Each row clears by itself. Never a secret.
import { existsSync, readFileSync, statSync, watch, type FSWatcher } from "node:fs";
import { basename, dirname, join } from "node:path";
import { DEFAULT_PROVIDER, providerOf, readRuntime, type Runtime } from "../runtime";
import { CONFIG_DIR_ENV } from "../runtime/claudeEnv";
import { API_KIND } from "../runtime/api";
import { labelOf } from "../runtime/providerMeta";
import { accountToken, ACCOUNT_ENV, DEFAULT_ACCOUNT } from "./accounts";
import { accountStore } from "../runtime/accountStore";
import { isLoginAccount, LOGIN_MARKER, loginDir } from "../runtime/claudeLogin";
import { agentsDir, BROWSER_ITEM, isAgentFile, namedIn, readDef, standingDir, typeDir } from "./agentEnv";
import { configDirOf, usesOwnDir } from "./agent-config";
import { tailLines } from "./bgjobs";
import { authCheckOff, authCommand, withConfigEnv } from "./director";
import { polledLately } from "./liveness";
import { loadedOf, type Report } from "./loaded";
import { isDirector } from "./roles";
import type { AgentRow } from "./routes";
import { checkSignIn, refreshSignIn, signInDue, WATCH_MS, type SignIn } from "../runtime/signin";
import { emit, flush, get, live, type Need, type NeedConnect } from "./store";
import { getConnection, onConnection, serviceOfServer } from "./connections/store";
import { getBrowser, onBrowser } from "./browser/store";
import { onSetup } from "./browser/who";
import type { ConnectionEvent, ConnectionState } from "./connections/types";
import { db } from "../core/db";
import { held } from "../core/slowLog";

type Row = Pick<AgentRow, "id" | "name"> & { account?: string | null; env_def?: string | null };
const rowOf = (id: string) => db().query("SELECT * FROM agents WHERE id = ?").get(id) as AgentRow | null;
/** What Claude Code calls a refused sign-in when it ends a turn (StopFailure). */
const REFUSED = "authentication_failed";
/** What a person does about a need, and where. */
type Todo = Pick<Need, "action" | "button">;
const MCP_TODO: Todo = { action: "Open the agent's terminal, run /mcp and sign in to this server.", button: "open-terminal" };
const WHY = { browser: "The browser is not signed in to this service: its pages do not work for the agent.", none: "Claude Code has no valid sign-in for this agent.", refused: "Claude refused the sign-in in the last turn.", mcp: "The server wants a sign-in before its tools work.", connection: "The connection waits for a sign-in before its tools work." };

/** Open a need (`todo`) or clear it (null). Says nothing when it is so already. */
export function setNeed(id: string, kind: Need["kind"], what: string, todo: (Todo & { why: string; connect?: NeedConnect; until?: number; attempt?: number }) | null, by: Need["by"] = "check") {
  const had = get(id)?.needs?.find((x) => x.kind === kind && x.what === what), same = (a?: NeedConnect, b?: NeedConnect) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  if (!had && !todo) return;
  if (had && todo && had.button === todo.button && had.why === todo.why && had.until === todo.until && had.attempt === todo.attempt && same(had.connect, todo.connect)) return;
  emit({ agent: id, type: "NeedChanged", data: { kind, what, ...(todo ? { why: todo.why, action: todo.action, button: todo.button, ...(todo.connect ? { connect: todo.connect } : {}), ...(todo.until ? { until: todo.until } : {}), ...(todo.attempt ? { attempt: todo.attempt } : {}) } : { action: null }), by }, source: "service" }); flush(); // the next question reads the row
}

// ---------- the Claude sign-in ----------
/** How this agent signs in: `what` (the account, or the agent when it signs in by itself), what a person does about it, and where it is asked. */
function signInOf(a: Row): { what: string; todo: Todo; account: string | null; command: string; shared: string } {
  const env = a.env_def ? JSON.parse(a.env_def) as { def: string; dir?: string } : null; let account: string | null = a.account ?? DEFAULT_ACCOUNT, seat = false;
  if (env) try { const d = readDef(env.def); account = d.account === "own" ? null : d.account; seat = d.chrome; } catch { /* the start says what is wrong with it */ }
  // a normal sign-in (claudeLogin.ts): one question per account, about its own folder; the owner signs in again on Connections
  if (account && !seat && isLoginAccount(account)) {
    const command = `${CONFIG_DIR_ENV}='${loginDir(account).replaceAll("'", "'\\''")}' claude auth status`;
    return { what: account, account, command, shared: command, todo: { action: `Sign in to account ${account} again: Connections, Sign in again.`, button: "open-connections" } };
  }
  const dir = env?.dir ?? configDirOf(a), acc = account && !seat && (env || usesOwnDir(a)) ? accountToken(account) : null, token = !!env && !!account && !seat;
  const command = acc ? withConfigEnv("claude auth status", dir, ACCOUNT_ENV[acc.kind], acc.read) : isDirector(a as AgentRow) && !env ? authCommand() : env ? `${CONFIG_DIR_ENV}='${dir.replaceAll("'", "'\\''")}' claude auth status` : "claude auth status";
  return {
    what: token || acc ? account! : env ? a.name : "claude", account: acc?.id ?? null, command, shared: acc?.read ?? command,
    todo: token || acc ? { action: "Run `claude setup-token`, save the token for this account, then start the agent again.", button: "save-token" } : env ? { action: "Open the agent's terminal and run /login.", button: "open-terminal" } : { action: "Run `claude auth login` in a terminal on this machine.", button: null },
  };
}
/** Only the default runtime has this sign-in: the check, a refused start and a refused turn are not for another provider's agent (its sign-in is its Connections row). */
const ownsDefaultSignIn = (id: string): boolean => providerOf(id) === DEFAULT_PROVIDER;
const claudeNeeds = (id: string) => (get(id)?.needs ?? []).filter((x) => x.kind === "claude-sign-in");
const signedIn = (id: string, only: (x: Need) => boolean = () => true) => { for (const x of claudeNeeds(id).filter(only)) setNeed(id, x.kind, x.what, null); };

/** Its start was refused for the sign-in. */
export function noSignIn(a: Row) { if (!ownsDefaultSignIn(a.id)) return; const s = signInOf(a); setNeed(a.id, "claude-sign-in", s.what, { ...s.todo, why: WHY.none }); }
/** Its start has a sign-in: what an earlier refused start said is over. What a turn showed stays until a newer token or a good turn. */
export const hasSignIn = (a: Row) => signedIn(a.id, (x) => x.by === "check");
/** A turn ended: `error` is Claude Code's word for the failure, null for an answer. */
export function turnOver(id: string, error: string | null) {
  if (!ownsDefaultSignIn(id)) return;
  if (error === null) signedIn(id); else if (error === REFUSED) { const a = rowOf(id); if (a) { const s = signInOf(a); setNeed(id, "claude-sign-in", s.what, { ...s.todo, why: WHY.refused }, "turn"); } }
}
/** A process said hello; `fresh`: a new one, not a plugin reload of the same. A token that was saved after the refusal gets a new chance; the next
 *  turn says whether it works. A server whose setup got the connection is done by a new process: it starts with the connection. */
export function restarted(id: string, fresh = true) {
  if (fresh) for (const x of get(id)?.needs ?? []) if (x.connect?.given) setNeed(id, x.kind, x.what, null);
  const open = claudeNeeds(id); if (!open.length) return;
  const a = rowOf(id), acct = a && signInOf(a).account;
  let saved = (acct && accountStore().savedAt(acct)) || 0;
  if (acct && isLoginAccount(acct)) try { saved = statSync(join(dirname(loginDir(acct)), LOGIN_MARKER)).mtimeMs; } catch { /* none */ }
  signedIn(id, (x) => saved > x.at);
}

/** With a refused sign-in Claude Code also refuses its plugins the network, so such an agent cannot say it. What its own session file says last: the error of that answer. */
function lastError(rt: Runtime, dir: string, since: number): string | null {
  let file = "", at = since;
  try { for (const f of rt.transcriptFiles(dir, { nested: true })) { const m = statSync(f).mtimeMs; if (m >= at) { file = f; at = m; } } } catch { /* no session yet */ }
  for (const l of file ? tailLines(file, 2000, 512_000).reverse() : []) try { const j = JSON.parse(l) as { type?: string; error?: string }; if (j.type === "assistant") return j.error ?? null; } catch { /* cut */ }
  return null;
}
function silentRefusals() {
  for (const a of db().query("SELECT * FROM agents WHERE archived_at IS NULL AND env_def IS NOT NULL").all() as AgentRow[]) {
    const s = get(a.id), dir = (JSON.parse(a.env_def!) as { dir?: string }).dir;
    if (s && dir && !s.asleepAt && s.life !== "gone" && !polledLately(a.id) && lastError(readRuntime({ provider: providerOf(a.id) }), dir, s.spawnedAt) === REFUSED) turnOver(a.id, REFUSED);
  }
}

/** Ask Claude Code about each sign-in that is due: one question for all agents that share one, and its answer on each of them. */
export async function checkSignIns(ask: (command: string) => Promise<SignIn> = checkSignIn, now = Date.now()): Promise<void> {
  silentRefusals();
  const groups = new Map<string, { command: string; agents: AgentRow[] }>();
  const asks = (db().query("SELECT id FROM agents WHERE archived_at IS NULL").all() as { id: string }[]).map((r) => r.id).filter((id) => claudeNeeds(id).length); // one that could not start waits here
  for (const id of new Set([...live().filter((s) => !s.asleepAt).map((s) => s.id), ...asks])) {
    const a = rowOf(id); if (!a || !ownsDefaultSignIn(id)) continue;
    const { command, shared } = signInOf(a), g = groups.get(shared) ?? groups.set(shared, { command, agents: [] }).get(shared)!; g.agents.push(a);
  }
  for (const [key, g] of groups) {
    if (!signInDue(key, now)) continue;
    const { signedIn: yes } = await refreshSignIn(() => ask(g.command), () => now, key);
    for (const a of g.agents) if (yes === false) noSignIn(a); else if (yes) hasSignIn(a);
  }
}
let timer: ReturnType<typeof setInterval> | null = null, watching = false;
/** A hand edit of a setup file (types/<type>/setup.json, a standing agent's setup.json) never passes browser/who.ts, so one fs watch on both
 *  folders announces it. A burst of events is one run of setupChanged. Returns the stop function. */
export function watchSetups(wait = 150): () => void {
  const ws: FSWatcher[] = []; let t: ReturnType<typeof setTimeout> | null = null;
  const fire = () => { if (t) clearTimeout(t); t = setTimeout(() => { t = null; try { setupChanged(); } catch { /* the next change tries again */ } }, wait); t.unref?.(); };
  for (const dir of [join(agentsDir(), "types"), standingDir()]) {
    try { if (existsSync(dir)) { const w = watch(dir, { recursive: true }, (_e, f) => { if (!f || basename(String(f)) === "setup.json") fire(); }); w.on("error", () => { /* a folder that left stops its watch */ }); w.unref?.(); ws.push(w); } } catch { /* no watch: the start of an agent still reads its setup */ }
  }
  return () => { if (t) clearTimeout(t); for (const w of ws) w.close(); };
}
export function startNeedsWatch() {
  try { setupChanged(); } catch { /* the next change tries again */ } // boot: a need kept from before reads its setup and its browsers again
  if (!watching) { watching = true; onConnection(connectionChanged); onBrowser(browserChanged); onSetup(setupChanged); watchSetups(); } // a connection need does not ask Claude Code, so it does not wait for the auth check
  if (timer || authCheckOff()) return;
  timer = setInterval(() => { void held("tick needs", () => checkSignIns()).catch(() => { /* next tick */ }); }, WATCH_MS); timer.unref?.();
}

// ---------- the api endpoint (runtime/api.ts) ----------
const ENDPOINT = "endpoint";
/** An api agent's turn ended (routes.ts /events). `error`: the endpoint failed, `text` is the adapter's fixed phrase (never the key)
 *  and the need says it; `answer`: a good turn clears the need. Other rows and other reasons: nothing. */
export function apiTurnOver(id: string, reason: string, text: string) {
  if (providerOf(id) !== API_KIND) return;
  if (reason === "answer") setNeed(id, "api-turn", ENDPOINT, null, "turn");
  else if (reason === "error") setNeed(id, "api-turn", ENDPOINT, { action: "Check the endpoint address and its key variable in runtimes.json, then send the agent a message.", button: null, why: `The endpoint failed in the last turn: ${text.slice(0, 200)}.` }, "turn");
}

// ---------- a provider's usage limit ----------
/** A turn ended (routes.ts /events): `limit` is a runtime signal, null for a good turn, which clears it. The line uses the runtime's label. */
export function limitTurnOver(id: string, limit: { kind?: "usage" | "busy"; text: string; resetsAt?: number } | null) {
  const what = labelOf(readRuntime({ provider: providerOf(id) }));
  const kind = limit?.kind === "busy" ? "busy" : "usage-limit";
  for (const x of (get(id)?.needs ?? []).filter((n) => (n.kind === "usage-limit" || n.kind === "busy") && (limit === null || n.kind !== kind || n.what !== what))) setNeed(id, x.kind, x.what, null, "turn");
  if (limit?.kind === "busy") {
    const attempt = (get(id)?.needs ?? []).find((n) => n.kind === "busy" && n.what === what)?.attempt ?? 0;
    setNeed(id, "busy", what, { action: "The provider is temporarily unavailable; retry the agent shortly.", button: null, why: sentence(limit.text), attempt: attempt + 1 }, "turn");
  } else if (limit) setNeed(id, "usage-limit", what, { action: "Wait for the reset, or pick another model, then send the agent a message.", button: null, why: sentence(limit.text), ...(Number(limit.resetsAt) > 0 ? { until: Number(limit.resetsAt) } : {}) }, "turn");
}

/** The provider's words as one sentence of at most 200 characters: the action text follows it. */
const sentence = (t: string) => { const s = t.replace(/\s+/g, " ").trim().slice(0, 200); return /[.!?]$/.test(s) ? s : `${s}.`; };
/** One event of /events (routes.ts): a TurnEnded or TurnFailed with `data.limit` opens the need; a TurnEnded answer clears it. */
export function limitEvent(id: string, e: { type?: unknown; data?: unknown }) {
  if (e.type !== "TurnEnded" && e.type !== "TurnFailed") return;
  const d = (e.data ?? {}) as { reason?: unknown; limit?: { kind?: unknown; text?: unknown; resetsAt?: unknown } | null };
  if (d.limit && typeof d.limit.text === "string" && d.limit.text) limitTurnOver(id, { kind: d.limit.kind === "busy" ? "busy" : "usage", text: d.limit.text, ...(Number(d.limit.resetsAt) > 0 ? { resetsAt: Number(d.limit.resetsAt) } : {}) });
  else if (e.type === "TurnEnded" && d.reason === "answer") limitTurnOver(id, null);
}

// ---------- MCP servers ----------
/** The agent's plugin said how its servers stand. Only a server that its setup or its repo names counts: any other is not its work. */
export function serversSaid(id: string, report: Report | undefined) {
  const a = rowOf(id); if (!a || !report?.servers) return;
  const want = new Set(report.servers.some((s) => s.state === "needs-auth") ? loadedOf(a.name, a.project ?? "", report).rows.filter((r) => r.kind === "server" && r.defined && r.state === "needs-auth").map((r) => r.name) : []);
  for (const x of get(id)?.needs ?? []) if (x.kind === "mcp-sign-in" && !want.has(x.what)) setNeed(id, x.kind, x.what, null);
  for (const name of want) setNeed(id, "mcp-sign-in", name, serverTodo(a, name));
}
const CONNECT_TODO: Todo = { action: "Connect it once: the agent then uses the connection in place of this server.", button: "connect" };
/** What a person does about a server that wants a sign-in: connect it in the window, start the agent when its setup has the connection now, else the terminal. */
function serverTodo(a: Row, server: string): Todo & { why: string; connect?: NeedConnect } {
  const connect = connectOf(a, server); if (connect) return { ...CONNECT_TODO, connect, why: WHY.mcp };
  const given = givenOf(a, server, get(a.id)?.needs?.find((x) => x.kind === "mcp-sign-in" && x.what === server)?.connect);
  return given ? { action: "Start the agent again: its next start uses the connection.", button: "connect", connect: given, why: `${given.label} is connected. The agent uses it from its next start.` } : { ...MCP_TODO, why: WHY.mcp };
}
/** The setup no longer names `server` and has a connection of its service in its place (browser/who.ts move): the need is done once a new
 *  process runs. The place stays the one the need named. Null: the setup still names it, or has no such connection. */
function givenOf(a: Row, server: string, had?: NeedConnect): NeedConnect | null {
  try {
    const def = a.env_def ? (JSON.parse(a.env_def) as { def?: string }).def : undefined; if (!def || !existsSync(def)) return null;
    const d = readDef(def), s = serviceOfServer(server); if (!s || d.servers.includes(server)) return null;
    if (!Object.keys(d.connections).some((n) => getConnection(n)?.service === s.id)) return null;
    const place = had ? { type: had.type, ...(had.agent ? { agent: had.agent } : {}) } : isAgentFile(def) ? { type: String((JSON.parse(readFileSync(def, "utf8")) as { identity?: unknown }).identity ?? ""), agent: basename(dirname(def)) } : { type: basename(dirname(def)) };
    return { service: s.id, label: s.label, ...place, given: true };
  } catch { return null; }
}
/** A setup file changed (browser/who.ts onSetup): each open server need of a live agent reads its setup again. */
export function setupChanged() {
  for (const s of live()) {
    const a = rowOf(s.id); if (!a) continue;
    browserNeeds(a); // the browser list of the setup is read again: a line that left the setup takes its need with it
    for (const x of s.needs ?? []) if (x.kind === "mcp-sign-in" && x.button === "connect") setNeed(a.id, x.kind, x.what, serverTodo(a, x.what));
  }
}
/** The connect window can do a server need when a setup of the agent names the server under `servers` (so a move can take its place) and
 *  the server's address is a service of the window (connections/store.ts serviceOfServer). The place: the agent's type; for a standing
 *  agent with a file, its own part when that names the server (`agent`), else its identity. A server of the repo or of no setup stays in
 *  the terminal. */
function connectOf(a: Row, server: string): NeedConnect | null {
  try {
    const env = a.env_def ? JSON.parse(a.env_def) as { def?: string } : null, def = env?.def; if (!def) return null;
    const place = placeOf(def, server); if (!place) return null;
    const s = serviceOfServer(server); return s ? { service: s.id, label: s.label, ...place } : null;
  } catch { return null; }
}
/** Where a setup file names `server`: the type, or a standing agent's own part (`agent`) or its identity. Null when no such file names it. */
function placeOf(def: string, server: string): { type: string; agent?: string } | null {
  const names = (f: string) => existsSync(f) && readDef(f).servers.includes(server);
  if (!isAgentFile(def)) { const type = basename(dirname(def)); return join(typeDir(type), "setup.json") === def && names(def) ? { type } : null; }
  const own = JSON.parse(readFileSync(def, "utf8")) as { identity?: unknown; servers?: unknown }, id = String(own.identity ?? "");
  if (!readDef(def).servers.includes(server)) return null; // switched off
  if (Array.isArray(own.servers) && own.servers.includes(server)) return { type: id, agent: basename(dirname(def)) };
  return names(join(typeDir(id), "setup.json")) ? { type: id } : null;
}

// ---------- connections ----------
const CONNECTION_TODO: Todo = { action: "Open Connections and sign in to it.", button: "open-connections" };
const waits = (state: ConnectionState | null | undefined) => state === "new" || state === "needs-sign-in";
/** The connections that the setup of this agent names; none for an agent without a setup or with a broken one. */
function connectionsOf(a: Row): string[] {
  try { const env = a.env_def ? JSON.parse(a.env_def) as { def?: string } : null; return env?.def ? Object.keys(readDef(env.def).connections) : []; } catch { return []; }
}
/** At each start: a need for each connection of its setup that waits for the owner's sign-in, and none for the others. */
export function connectionNeeds(a: Row) {
  const names = connectionsOf(a);
  for (const x of get(a.id)?.needs ?? []) if (x.kind === "connection-sign-in" && !names.includes(x.what)) setNeed(a.id, x.kind, x.what, null);
  for (const name of names) setNeed(a.id, "connection-sign-in", name, waits(getConnection(name)?.state) ? { ...CONNECTION_TODO, why: WHY.connection } : null);
}
/** A connection changed (store.ts onConnection): each live agent that uses it shows or clears the need. A removed one needs no sign-in. */
export function connectionChanged(e: ConnectionEvent) {
  for (const s of live()) {
    const a = rowOf(s.id); if (!a || !connectionsOf(a).includes(e.name)) continue;
    setNeed(a.id, "connection-sign-in", e.name, waits(e.state) ? { ...CONNECTION_TODO, why: WHY.connection } : null);
  }
}

// ---------- the agents' browser (browser/join.ts) ----------
/** The browsers and services that the setup of this agent names; none for an agent without a setup or with a broken one. */
function browsersOf(a: Row): string[] {
  try { const env = a.env_def ? JSON.parse(a.env_def) as { def?: string } : null; return env?.def ? namedIn(readDef(env.def)).map((x) => `${x.browser}/${x.service}`) : []; } catch { return []; }
}
/** The setup names this item with a browser in front (`google/google`), not as a bare service for the default browser. */
function explicitIn(a: Row, what: string): boolean {
  try {
    const env = a.env_def ? JSON.parse(a.env_def) as { def?: string } : null;
    return !!env?.def && readDef(env.def).browser.some((s) => BROWSER_ITEM.exec(s)?.[1] !== undefined && `${BROWSER_ITEM.exec(s)![1]}/${BROWSER_ITEM.exec(s)![2]}` === what);
  } catch { return false; }
}
/** A need for each browser service of its setup that is not signed in, and none for the others. At each start and at each change of a browser. */
export function browserNeeds(a: Row) {
  const named = browsersOf(a);
  for (const x of get(a.id)?.needs ?? []) if (x.kind === "browser-sign-in" && !named.includes(x.what)) setNeed(a.id, x.kind, x.what, null);
  for (const what of named) {
    const [browser, service] = what.split("/") as [string, string];
    const rec = getBrowser(browser); // a record that is gone (removed) has nothing to sign in to: only the owner's first sign-in makes the default browser
    setNeed(a.id, "browser-sign-in", what, rec ? (rec.services?.[service]?.state === "signed-in" ? null : { ...CONNECTION_TODO, why: WHY.browser }) : explicitIn(a, what) ? null : { ...CONNECTION_TODO, why: WHY.browser });
  }
}
/** A browser record changed (store.ts onBrowser): each live agent that names it shows or clears the need. */
export function browserChanged(name: string) {
  for (const s of live()) { const a = rowOf(s.id); if (a && browsersOf(a).some((w) => w.startsWith(`${name}/`))) browserNeeds(a); }
}
