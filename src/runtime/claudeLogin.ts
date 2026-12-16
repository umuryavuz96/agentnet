// A Claude account with a normal sign-in (`claude auth login --claudeai`): its own Claude Code config folder inside agentnet,
// <home>/accounts/<id>/claude, and the marker file accounts/<id>/login (not a secret). Claude Code keeps the login itself, in the
// macOS keychain item "Claude Code-credentials-<first 8 hex of sha256(folder)>" (a file .credentials.json elsewhere), and renews it.
// agentnet stores no token for such an account. It asks Claude Code whether the folder is signed in and until when (`claude auth status`),
// and reads the access token only to ask Anthropic's usage endpoint (claudeUsageApi.ts). Nothing here logs or returns a token.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "../core/config";
import { accountDir, DEFAULT_ACCOUNT } from "../core/layout";
import { CLAUDE_KIND } from "./claude";
import { CONFIG_DIR_ENV } from "./claudeEnv";

const ID = /^[a-z0-9-]{1,32}$/;
export const LOGIN_MARKER = "claude-login"; // not "login": another provider's account folder may hold a file of that name
/** The config folder of a normal sign-in: accounts/<id>/claude, or the folder its marker names (a renamed account keeps the folder it signed in
 *  with: Claude Code names the keychain item after the folder's path, so the folder cannot move). */
export function loginDir(id: string, root: string = ROOT): string {
  const own = join(accountDir(CLAUDE_KIND, id, root), "claude");
  try { const p = readFileSync(join(accountDir(CLAUDE_KIND, id, root), LOGIN_MARKER), "utf8").trim(); if (p.startsWith(join(root, "accounts") + "/") && !p.includes("..") && existsSync(p)) return p; } catch { /* no marker */ }
  return own;
}
/** Is this account a normal sign-in (its marker is there)? */
export const isLoginAccount = (id: string | null | undefined, root: string = ROOT): boolean => !!id && ID.test(id) && existsSync(join(accountDir(CLAUDE_KIND, id, root), LOGIN_MARKER));
/** Mark the account as a normal sign-in, after Claude Code said the folder is signed in. */
export const markLogin = (id: string, root: string = ROOT, dir?: string): void => writeFileSync(join(accountDir(CLAUDE_KIND, id, root), LOGIN_MARKER), `${dir ?? "claude auth login"}\n`, { mode: 0o600 });
/** The keychain item Claude Code keeps the login of a config folder in (a folder other than ~/.claude). */
export const keychainItem = (dir: string): string => `Claude Code-credentials-${createHash("sha256").update(dir).digest("hex").slice(0, 8)}`;

/** Only what a `claude` child needs: never a token of agentnet's own and never the caller's config folder. */
export function loginEnv(dir: string, env: Record<string, string | undefined> = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of ["PATH", "HOME", "USER", "LOGNAME", "LANG", "TERM", "TMPDIR"]) if (env[k] !== undefined) out[k] = env[k]!;
  out[CONFIG_DIR_ENV] = dir; out.NO_COLOR = "1";
  return out;
}

/** The env of the service's own small `claude -p` calls (goals, summaries, marks): the default account's normal sign-in in its agentnet
 *  folder, never the owner's ~/.claude. Without such an account the CLI uses the login it finds. No agent's name or token goes along. */
export function serviceEnv(root: string = ROOT): Record<string, string | undefined> {
  const id = DEFAULT_ACCOUNT, out = { ...process.env, AGENTNET_AGENT: "", AGENTNET_URL: "", AGENTNET_TOKEN_FILE: "" };
  return isLoginAccount(id, root) ? { ...out, [CONFIG_DIR_ENV]: loginDir(id, root) } : out;
}

export interface LoginStatus { signedIn: boolean; /** when the sign-in ends (ms), as Claude Code says; null when it does not say */ until: number | null; at: number }
/** What `claude auth status` printed: signed in, and the end of the sign-in. Null when the output is not its JSON. */
export function parseAuthStatus(out: string, now = Date.now()): LoginStatus | null {
  const at = out.indexOf("{"); if (at < 0) return null;
  try {
    const j = JSON.parse(out.slice(at, out.lastIndexOf("}") + 1)) as { loggedIn?: unknown; loginExpiresAt?: unknown };
    if (typeof j.loggedIn !== "boolean") return null;
    const e = j.loginExpiresAt, until = typeof e === "number" ? (e > 1e11 ? e : e * 1000) : typeof e === "string" && !Number.isNaN(Date.parse(e)) ? Date.parse(e) : null;
    return { signedIn: j.loggedIn, until, at: now };
  } catch { return null; }
}

const kept = new Map<string, LoginStatus>();
const KEEP_MS = 5 * 60_000;
/** Ask Claude Code about one account's folder (kept 5 minutes; `force` asks again). A test never runs the real CLI: null. */
export async function loginStatus(id: string, o: { force?: boolean; bin?: string; root?: string } = {}): Promise<LoginStatus | null> {
  if (process.env.NODE_ENV === "test" && !o.bin) return null;
  const k = kept.get(id); if (!o.force && k && Date.now() - k.at < KEEP_MS) return k;
  const dir = loginDir(id, o.root); if (!existsSync(dir)) return null;
  try {
    const p = Bun.spawn([o.bin ?? "claude", "auth", "status"], { env: loginEnv(dir), cwd: dir, stdout: "pipe", stderr: "ignore", stdin: "ignore" });
    const timer = setTimeout(() => { try { p.kill(); } catch { /* ended */ } }, 20_000);
    const out = await new Response(p.stdout as ReadableStream).text(); await p.exited; clearTimeout(timer);
    const s = parseAuthStatus(out); if (s) kept.set(id, s); return s;
  } catch { return null; }
}
/** The kept status, without asking (the router's hot path). */
export const keptLoginStatus = (id: string): LoginStatus | null => kept.get(id) ?? null;
export const forgetLoginStatus = (id?: string): void => { if (id) kept.delete(id); else kept.clear(); };

/** The access token of a normal sign-in, for the usage endpoint only: the folder's .credentials.json, else its keychain item. */
export async function loginAccessToken(id: string, root: string = ROOT): Promise<string | null> {
  if (process.env.NODE_ENV === "test") return null;
  const dir = loginDir(id, root);
  const fromJson = (raw: string): string | null => { try { const t = JSON.parse(raw)?.claudeAiOauth?.accessToken; return typeof t === "string" && t ? t : null; } catch { return null; } };
  try { const t = fromJson(readFileSync(join(dir, ".credentials.json"), "utf8")); if (t) return t; } catch { /* no file */ }
  if (process.platform !== "darwin") return null;
  try {
    const p = Bun.spawn(["/usr/bin/security", "find-generic-password", "-s", keychainItem(dir), "-w"], { stdout: "pipe", stderr: "ignore", stdin: "ignore" });
    const text = await new Response(p.stdout as ReadableStream).text();
    return (await p.exited) === 0 ? fromJson(text) : null;
  } catch { return null; }
}

/** Sign the folder out (`claude auth logout`): Claude Code removes its own keychain item. Before the folder is deleted. */
export async function logout(id: string, bin = "claude", root: string = ROOT): Promise<void> {
  if (process.env.NODE_ENV === "test" && bin === "claude") return;
  const dir = loginDir(id, root); if (!existsSync(dir)) return;
  try { const p = Bun.spawn([bin, "auth", "logout"], { env: loginEnv(dir), cwd: dir, stdout: "ignore", stderr: "ignore", stdin: "ignore" }); const t = setTimeout(() => { try { p.kill(); } catch { /* ended */ } }, 20_000); await p.exited; clearTimeout(t); } catch { /* the folder goes anyway */ }
  forgetLoginStatus(id);
}
