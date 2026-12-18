// Step 3: Claude accounts that spawned agents log in with (docs/internal/one-folder/SPEC-step3-config-dir.md).
// $AGENTNET_HOME/accounts/<id>/ (0700) is the account's folder. Its token (from `claude setup-token`) lives in the account store
// (src/runtime/accountStore.ts): the macOS keychain, else the file oauth-token (0600). agentnet runs on the
// Claude Code subscription only, so there is no API-key kind (test/hook-scripts.test.ts "no API key anywhere").
// Lists, logs and errors name the account, never its value. The boot script runs the store's read command inside "$(...)",
// so the token never lands in a boot file or a process list.
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Context, Hono } from "hono";
import { rootOnly } from "../core/access";
import { ROOT } from "../core/config";
import { db } from "../core/db";
import { problem, type Env } from "../core/http";
import { accountDir, DEFAULT_ACCOUNT } from "../core/layout";
import { logEvent } from "../core/logger";
import { assertInHome } from "../core/paths";
import { DEFAULT_PROVIDER, resolveRuntime, runtimes, type Runtime } from "../runtime";
import { accountStore, moveTokenFiles, type AccountStore, type MoveResult } from "../runtime/accountStore";
import { alreadyAdded, sameAs } from "../runtime/accountWho";
import { live } from "./store";
import { startAccountSignin, accountSignin, accountSigninCode, cancelAccountSignin } from "./accountSignin";
import { forgetLoginStatus, isLoginAccount, LOGIN_MARKER, loginDir, loginStatus, logout, markLogin } from "../runtime/accountLogin";

export const ACCOUNT_ID = /^[a-z0-9-]{1,32}$/;
export { DEFAULT_ACCOUNT };
export type AccountKind = "oauth";
/** The env var Claude Code reads the secret from. */
export const ACCOUNT_ENV: Record<AccountKind, string> = { oauth: "CLAUDE_CODE_OAUTH_TOKEN" };

/** What a start needs of an account's token: the env var, the account, and the shell command that prints it. */
export interface AccountTokenRef { env: string; account: string; read: string }
/** The token of an account for a start's env. A token that is gone stops the start, as a missing file did. */
export function tokenOf(id: string): string { const t = accountStore().read(id); if (!t) throw new AccountError(`account ${id} has no token`, 404); return t; }

export const accountsDir = () => join(ROOT, "accounts");
/** "own" already means the agent's own sign-in in a spawn, so no account may use it as its id. */
export const RESERVED_ACCOUNT = "own";

export class AccountError extends Error { constructor(msg: string, readonly status: 404 | 409 | 422) { super(msg); } }
/** The id rule of every provider: 1-32 lowercase letters, digits or dashes; "own" is reserved. The flat kind (Claude, accounts/<id>) may not
 *  start with `<kind>-` for another registered kind, so its folders never collide with theirs. The kinds come from the runtime registry. */
export function checkAccountId(kind: string, id: unknown): string {
  if (typeof id !== "string" || !ACCOUNT_ID.test(id)) throw new AccountError("id must be 1-32 lowercase letters, digits or dashes", 422);
  if (id === RESERVED_ACCOUNT) throw new AccountError(`the id "${RESERVED_ACCOUNT}" is reserved: it means the agent's own sign-in`, 422);
  if (kind === DEFAULT_PROVIDER) {
    const k = runtimes().map((r) => r.kind).find((x) => x !== DEFAULT_PROVIDER && id.startsWith(`${x}-`));
    if (k) throw new AccountError(`id may not start with "${k}-": that folder belongs to another provider`, 422);
  }
  return id;
}

/** Where an account's token is: its id and a shell command that prints it (no token inside), or null when there is none
 *  (an unknown or malformed id is null too). Read the token itself with accountStore().read(id). */
export function accountToken(id: string | null | undefined): { kind: AccountKind; id: string; read: string } | null {
  const a = id || DEFAULT_ACCOUNT, s = accountStore();
  return ACCOUNT_ID.test(a) && s.has(a) ? { kind: "oauth", id: a, read: s.readCommand(a) } : null;
}

/** At service start: old token files (accounts/<id>/oauth-token) move into the keychain (AGENT-1311). A dry run first names the ids;
 *  `dryRun` stops there and writes nothing. A file is removed only after its keychain copy reads back the same. Idempotent; Linux: nothing. */
export function upgradeAccountTokens(o: { dryRun?: boolean; to?: AccountStore; from?: AccountStore } = {}): MoveResult {
  const would = moveTokenFiles({ ...o, dryRun: true }).wouldMove;
  if (o.dryRun || !would.length) return { moved: [], kept: [], wouldMove: would };
  logEvent("info", "account tokens move to the keychain", { ids: would });
  const r = moveTokenFiles({ to: o.to, from: o.from, log: (msg, id) => logEvent("warn", msg, { id }) });
  if (r.moved.length) logEvent("info", "account tokens moved to the keychain", { ids: r.moved });
  return { ...r, wouldMove: would };
}

/** Live agents (not root) of this provider whose spawn named this account. */
export function agentsOn(kind: string, id: string): string[] {
  const names = new Set(live().map((s) => s.name));
  return (db().query("SELECT name, account, provider FROM agents WHERE archived_at IS NULL").all() as { name: string; account: string | null; provider: string | null }[])
    .filter((r) => (r.provider || DEFAULT_PROVIDER) === kind && (r.account || DEFAULT_ACCOUNT) === id && names.has(r.name)).map((r) => r.name);
}

/** How an account signs in: "normal" = `claude auth login` into its own folder (Claude Code keeps and renews it); "token" = a setup-token agentnet stores. */
export type LoginType = "normal" | "token";
export interface AccountInfo { id: string; provider: string; kind: AccountKind; added: number; agents: number; login: LoginType }
/** Is there an account of this id, of either login type? */
export const accountExists = (id: string | null | undefined): boolean => !!accountToken(id) || isLoginAccount(id || DEFAULT_ACCOUNT);
const hasFiles = (d: string): boolean => { try { return readdirSync(d).length > 0; } catch { return false; } };
/** The accounts of one provider (default: the default provider). The flat kind lists the folders that hold a token; another kind lists
 *  accounts/<kind>-<id> folders that hold a login file. */
export function listAccounts(kind: string = DEFAULT_PROVIDER): AccountInfo[] {
  let names: string[] = []; try { names = readdirSync(accountsDir()).sort(); } catch { /* no folders yet */ }
  const found = names.flatMap((n): AccountInfo[] => {
    if (kind === DEFAULT_PROVIDER) {
      if (!ACCOUNT_ID.test(n)) return [];
      if (isLoginAccount(n)) { let added = 0; try { added = Math.round(statSync(join(accountDir(kind, n), LOGIN_MARKER)).mtimeMs); } catch { /* none */ } return [{ id: n, provider: kind, kind: "oauth" as const, added, agents: agentsOn(kind, n).length, login: "normal" as const }]; }
      const f = accountToken(n);
      return f ? [{ id: n, provider: kind, kind: f.kind, added: accountStore().savedAt(n) ?? 0, agents: agentsOn(kind, n).length, login: "token" as const }] : [];
    }
    const id = n.startsWith(`${kind}-`) ? n.slice(kind.length + 1) : "", d = id ? accountDir(kind, id) : "";
    return id && ACCOUNT_ID.test(id) && id !== RESERVED_ACCOUNT && hasFiles(d) ? [{ id, provider: kind, kind: "oauth" as const, added: Math.round(statSync(d).mtimeMs), agents: agentsOn(kind, id).length, login: "normal" as const }] : [];
  });
  if (kind !== DEFAULT_PROVIDER && !found.some((a) => a.id === DEFAULT_ACCOUNT)) {
    try { const c = resolveRuntime({ provider: kind }).connect, home = c?.multiAccount ? c.home(DEFAULT_ACCOUNT) : null;
      if (home && hasFiles(home)) found.unshift({ id: DEFAULT_ACCOUNT, provider: kind, kind: "oauth", added: Math.round(statSync(home).mtimeMs), agents: agentsOn(kind, DEFAULT_ACCOUNT).length, login: "normal" });
    } catch { /* unknown provider */ }
  }
  return found;
}

/** Store a token: trimmed, no whitespace inside, at most 4096 chars. Replaces the account's earlier token. */
/** The plan the owner named for an account whose login does not report one (a setup-token login): accounts/<id>/plan, plain text, not a secret. */
export function setAccountPlan(id: unknown, plan: unknown): { id: string; plan: string | null } {
  checkAccountId(DEFAULT_PROVIDER, id);
  if (!accountExists(id as string)) throw new AccountError("no such account", 404);
  const p = typeof plan === "string" ? plan.trim().toLowerCase().replace(/\s+/g, " ") : "";
  if (p.length > 40 || /[^a-z0-9 x+-]/.test(p)) throw new AccountError("plan must be a short name like \"max\" or \"team premium\"", 422);
  const file = join(accountDir(DEFAULT_PROVIDER, id as string), "plan");
  if (p) writeFileSync(file, p + "\n", { mode: 0o600 }); else rmSync(file, { force: true });
  return { id: id as string, plan: p || null };
}
export function addAccount(id: unknown, v: { token?: unknown; apiKey?: unknown }): AccountInfo {
  checkAccountId(DEFAULT_PROVIDER, id);
  if (isLoginAccount(id as string)) throw new AccountError("this account signs in normally; remove it first to use a token", 409);
  if (v.apiKey !== undefined && v.apiKey !== null) throw new AccountError("API keys are not supported: agentnet runs on the Claude Code subscription; give the token from `claude setup-token`", 422);
  const kind: AccountKind = "oauth", val = typeof v.token === "string" ? v.token.trim() : "";
  if (!val) throw new AccountError("token is empty", 422);
  if (/\s/.test(val)) throw new AccountError("token has whitespace inside", 422);
  if (val.length > 4096) throw new AccountError("token is longer than 4096 characters", 422);
  const twin = listAccounts().find((a) => a.id !== id && a.login === "token" && accountStore().read(a.id)?.trim() === val);
  if (twin) throw new AccountError(alreadyAdded(twin.id), 409);
  const d = accountDir(DEFAULT_PROVIDER, id as string);
  assertInHome(d, "account folder");
  mkdirSync(accountsDir(), { recursive: true, mode: 0o700 }); chmodSync(accountsDir(), 0o700);
  mkdirSync(d, { recursive: true, mode: 0o700 }); chmodSync(d, 0o700);
  accountStore().write(id as string, val);
  logEvent("info", "account added", { id, kind });
  return { id: id as string, provider: DEFAULT_PROVIDER, kind, added: accountStore().savedAt(id as string) ?? Date.now(), agents: agentsOn(DEFAULT_PROVIDER, id as string).length, login: "token" };
}
/** Remove one account of one provider: only its folder. Refused while a live agent of that provider uses it.
 *  A normal sign-in is signed out first (`claude auth logout` removes Claude Code's own keychain item). */
export async function removeAccount(kind: string, id: string): Promise<void> {
  if (!ACCOUNT_ID.test(id) || !existsSync(accountDir(kind, id))) throw new AccountError(`no account ${id}`, 404);
  const on = agentsOn(kind, id);
  if (on.length) throw new AccountError(`account ${id} is in use by ${on.join(", ")}; despawn them first`, 409);
  if (kind === DEFAULT_PROVIDER && isLoginAccount(id)) await logout(id);
  if (kind === DEFAULT_PROVIDER) accountStore().remove(id); // the keychain item; the folder below holds the file or the marker
  rmSync(accountDir(kind, id), { recursive: true, force: true });
  logEvent("info", "account removed", { id, provider: kind });
}

/** Rename a normal sign-in: `to` takes over `from`'s login (its folder stays where it is: Claude Code's keychain item is named after it).
 *  Refused while a live agent uses `from`. `to` may be a token account whose token is gone; any other existing `to` is refused. */
export function renameLoginAccount(from: unknown, to: unknown): { from: string; to: string } {
  checkAccountId(DEFAULT_PROVIDER, from); checkAccountId(DEFAULT_PROVIDER, to);
  const f = from as string, t = to as string;
  if (f === t) throw new AccountError("same name", 422);
  if (!isLoginAccount(f)) throw new AccountError(`no normal sign-in ${f}`, 404);
  const on = agentsOn(DEFAULT_PROVIDER, f); if (on.length) throw new AccountError(`account ${f} is in use by ${on.join(", ")}; despawn them first`, 409);
  if (isLoginAccount(t)) throw new AccountError(`account ${t} already exists`, 409);
  if (accountToken(t)) { if (accountStore().read(t) !== null) throw new AccountError(`account ${t} has a token; remove it first`, 409); accountStore().remove(t); }
  const dir = loginDir(f), d = accountDir(DEFAULT_PROVIDER, t);
  assertInHome(d, "account folder"); mkdirSync(d, { recursive: true, mode: 0o700 }); chmodSync(d, 0o700);
  markLogin(t, ROOT, dir); rmSync(join(accountDir(DEFAULT_PROVIDER, f), LOGIN_MARKER), { force: true });
  forgetLoginStatus(f); forgetLoginStatus(t);
  logEvent("info", "account renamed", { from: f, to: t });
  return { from: f, to: t };
}

/** What the Connections page shows of one account's room: its plan, its windows, and why it is stopped (null: it counts). */
export interface AccountUsage { plan: string | null; readAt: number | null; stopped: string | null; unread?: string; windows: { kind: string; hours: number; pct: number; resetsAt: number | null }[] }
/** The accounts with each one's own usage reading (the router's snapshot). A read that fails gives usage null, never a number made up. */
export async function accountsWithUsage(now = Date.now(), rts: Runtime[] = runtimes()): Promise<(AccountInfo & { usage: AccountUsage | null; sameAs?: string })[]> {
  const list = listAccounts(); let by = new Map<string, AccountUsage>();
  // read each account now (the reader keeps a reading 5 minutes, so a page load costs at most one call per account): a new account shows its numbers at once
  await Promise.all(rts.filter((r) => r.kind === DEFAULT_PROVIDER && r.refreshAccount).map((r) => r.refreshAccount!(list.map((a) => a.id)).catch(() => {})));
  try {
    const { providerSnapshot } = await import("./providerSnapshot"), rt = rts.filter((r) => r.kind === DEFAULT_PROVIDER);
    by = new Map(providerSnapshot(now, rt).providers.flatMap((p) => p.accounts).map(({ id, ...u }) => [id, u]));
  } catch { /* no snapshot: no usage */ }
  const st = new Map(await Promise.all(list.filter((a) => a.login === "normal" && a.provider === DEFAULT_PROVIDER).map(async (a) => [a.id, await loginStatus(a.id).catch(() => null)] as const)));
  const marks = [...st].map(([id, s]) => [id, s?.who] as const), twin = (id: string) => sameAs(id, st.get(id)?.who, marks);
  return list.map((a) => ({ ...a, ...(twin(a.id) ? { sameAs: twin(a.id)! } : {}), ...(st.has(a.id) ? { signedIn: st.get(a.id)?.signedIn ?? null, until: st.get(a.id)?.until ?? null } : {}), usage: by.get(a.id) ?? null }));
}

export function accountRoutes(api: Hono<Env>) {
  const fail = (c: Context<Env>, e: unknown) => {
    if (e instanceof AccountError) return problem(c, e.status, e.status === 404 ? "Not Found" : e.status === 409 ? "Conflict" : "Can't do that", e.message);
    logEvent("warn", "account write failed", { error: (e as Error).name }); // the message may carry a path, never the secret; keep it out anyway
    return problem(c, 500, "Internal Server Error", "could not store the account");
  };
  api.post("/accounts/:id/signin", rootOnly, async (c) => { try { const b = await c.req.json().catch(() => ({})) as { type?: unknown }; return c.json(await startAccountSignin(c.req.param("id"), b?.type === "token" ? "token" : "normal")); } catch (e) { return fail(c, e); } });
  api.get("/accounts/:id/signin", rootOnly, (c) => { try { return c.json(accountSignin(c.req.param("id"))); } catch (e) { return fail(c, e); } });
  api.post("/accounts/:id/signin/code", rootOnly, async (c) => { try { const b = await c.req.json().catch(() => ({})); return c.json(accountSigninCode(c.req.param("id"), b.code)); } catch (e) { return fail(c, e); } });
  api.delete("/accounts/:id/signin", rootOnly, (c) => { try { return c.json(cancelAccountSignin(c.req.param("id"))); } catch (e) { return fail(c, e); } });
  api.get("/accounts", rootOnly, async (c) => c.json({ accounts: await accountsWithUsage() }));
  api.post("/accounts/:id/rename", rootOnly, async (c) => { try { const b = await c.req.json().catch(() => ({})) as { to?: unknown }; return c.json(renameLoginAccount(c.req.param("id"), b?.to)); } catch (e) { return fail(c, e); } });
  api.put("/accounts/:id/plan", rootOnly, async (c) => { try { const b = await c.req.json().catch(() => ({})); return c.json(setAccountPlan(c.req.param("id"), b.plan)); } catch (e) { return fail(c, e); } });
  api.post("/accounts", rootOnly, async (c) => {
    let b: Record<string, unknown> = {}; try { const j = await c.req.json(); if (j && typeof j === "object") b = j as Record<string, unknown>; } catch { /* empty */ }
    try { return c.json(addAccount(b.id, { token: b.token, apiKey: b.apiKey }), 201); } catch (e) { return fail(c, e); }
  });
  api.delete("/accounts/:id", rootOnly, async (c) => { try { await removeAccount(DEFAULT_PROVIDER, c.req.param("id")); return c.json({ removed: c.req.param("id") }); } catch (e) { return fail(c, e); } });
}
