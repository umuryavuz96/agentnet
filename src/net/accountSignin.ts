// A token-account sign-in runs in a private, disposable home. Terminal output is never logged or returned.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Terminal } from "@xterm/headless";
import { DEFAULT_PROVIDER, resolveRuntime } from "../runtime";
import { catchOpen } from "../runtime";
import { AccountError, addAccount, accountToken, checkAccountId, listAccounts } from "./accounts";
import { isLoginAccount, loginArgv, loginDir, loginEnv, loginStatus, logout, markLogin } from "../runtime/accountLogin";
import { alreadyAdded, sameAs } from "../runtime/accountWho";
import { accountDir } from "../core/layout";
import { accountStore } from "../runtime/accountStore";

type State = "starting" | "waiting" | "done" | "failed" | "cancelled";
interface View { state: State; url: string | null; needsCode: boolean; reason: string | null }
interface Login { view: View; pid: number | null; tty: Bun.Terminal; dir: string; timer: ReturnType<typeof setTimeout>; settle: ReturnType<typeof setTimeout> | null; grab: ReturnType<typeof catchOpen>; screen: Terminal; codeSent: boolean }
const running = new Map<string, Login>();
const live = (v: View) => v.state === "starting" || v.state === "waiting";
const config = () => resolveRuntime({ provider: DEFAULT_PROVIDER }).tokenAccounts?.signin;
const view = (l: Login): View => ({ ...l.view });
function end(l: Login, state: State, reason: string | null = null) {
  if (!live(l.view)) return;
  l.view = { ...l.view, state, reason, needsCode: false };
  clearTimeout(l.timer); if (l.settle) clearTimeout(l.settle);
  if (l.pid !== null) { try { process.kill(-l.pid, "SIGKILL"); } catch { try { process.kill(l.pid, "SIGKILL"); } catch {} } }
  l.grab.remove();
}
function snapshot(t: Terminal): string {
  const b = t.buffer.active, lines: string[] = [];
  for (let i = 0; i < b.length; i++) { const line = b.getLine(i); if (!line) continue; const text = line.translateToString(true); if (line.isWrapped && lines.length) lines[lines.length - 1] += text; else lines.push(text); }
  return lines.join("\n");
}
/** The other normal sign-in of the same account, asked now; null: none. */
async function twinOf(id: string, who: string | null | undefined, bin: string): Promise<string | null> {
  if (!who) return null;
  const others = listAccounts().filter((a) => a.login === "normal" && a.id !== id);
  return sameAs(id, who, await Promise.all(others.map(async (a) => [a.id, (await loginStatus(a.id, { force: true, bin }).catch(() => null))?.who] as const)));
}
/** `type` "normal": the CLI's own sign-in (loginArgv) into the account's own folder (a new account, or the same one signed in again); the CLI
 *  keeps the login. "token": the CLI's token command in a throwaway home; agentnet stores the token it prints. */
export async function startAccountSignin(id: string, type: "normal" | "token" = "normal"): Promise<View> {
  checkAccountId(DEFAULT_PROVIDER, id);
  // a token account whose token is gone (removed from the store, say) signs in normally in its place; one with a token stays as it is
  if (accountToken(id)) { if (type === "normal" && accountStore().read(id) === null) accountStore().remove(id); else throw new AccountError("account already exists", 409); }
  if (type === "token" && isLoginAccount(id)) throw new AccountError("this account signs in normally; use Sign in again", 409);
  const existing = running.get(id); if (existing && live(existing.view)) return view(existing);
  const adapter = config(); if (!adapter) throw new AccountError("sign-in is unavailable", 422);
  const normal = type === "normal", fresh = normal && !existsSync(loginDir(id));
  if (normal) for (const d of [join(accountDir(DEFAULT_PROVIDER, id), ".."), accountDir(DEFAULT_PROVIDER, id), loginDir(id)]) { mkdirSync(d, { recursive: true, mode: 0o700 }); chmodSync(d, 0o700); }
  const dir = normal ? loginDir(id) : mkdtempSync(join(tmpdir(), "agentnet-account-signin-")), grab = catchOpen();
  const screen = new Terminal({ cols: 512, rows: 40, scrollback: 100, allowProposedApi: true });
  let l!: Login;
  const tty = new Bun.Terminal({ cols: 512, rows: 40, data: (_t, data) => {
    screen.write(new Uint8Array(data), () => {
      if (!live(l.view)) return;
      if (l.settle) clearTimeout(l.settle);
      l.settle = setTimeout(() => {
        if (!live(l.view)) return;
        const output = snapshot(screen), url = adapter.link(output);
        if (url && l.view.state === "starting") { l.view.url = url; l.view.state = "waiting"; }
        if (!l.codeSent && adapter.needsCode(output) && l.view.state === "waiting") l.view.needsCode = true;
        // after the code: a line the CLI shows as an error ends the sign-in with that line, so the owner sees why (never a token: none was printed)
        if (l.codeSent && !adapter.token(output)) { const bad = output.split("\n").map((x) => x.trim()).find((x) => /\b(error|invalid|failed|expired)\b/i.test(x)); if (bad) { end(l, "failed", bad.slice(0, 200)); return; } }
        if (normal) return; // the end of the process says how it went (below)
        const token = adapter.token(output);
        if (token) { try { if (accountToken(id)) throw new Error(); addAccount(id, { token }); end(l, "done"); } catch { end(l, "failed", "could not store the account"); } }
      }, 300);
    });
  } });
  l = { view: { state: "starting", url: null, needsCode: false, reason: null }, pid: null, tty, dir, grab, screen, codeSent: false, settle: null, timer: setTimeout(() => end(l, "failed", "the sign-in took too long"), 600_000) };
  running.set(id, l);
  try {
    const env = Object.fromEntries(["PATH", "LANG", "TERM", "FAKE_SIGNIN_INFO"].flatMap((key) => process.env[key] === undefined ? [] : [[key, process.env[key]!]])) as Record<string, string>;
    // normal: the real HOME (the login keychain is found through it) and the account's folder; no token of agentnet's own goes along
    Object.assign(env, normal ? { ...loginEnv(dir), BROWSER: "/usr/bin/false" } : adapter.env(dir), { PATH: grab.path(process.env.PATH), NO_COLOR: "1" });
    const argv = normal ? loginArgv() : adapter.argv(process.env);
    const p = Bun.spawn(argv, { env, cwd: dir, terminal: tty, detached: true }); l.pid = p.pid;
    const cleanup = () => { try { tty.close(); } catch {} screen.dispose(); if (!normal) rmSync(dir, { recursive: true, force: true }); else if (fresh && !isLoginAccount(id)) rmSync(accountDir(DEFAULT_PROVIDER, id), { recursive: true, force: true }); };
    void p.exited.then(async (code) => {
      await Bun.sleep(350);
      if (normal && live(l.view)) { // the folder goes along: a renamed account signs in where its login always was
        const st = code === 0 ? await loginStatus(id, { force: true, bin: argv[0] }).catch(() => null) : null;
        // a new account that another one already signs in to is not kept; Sign in again keeps its account, and the list then says which one is the same
        const twin = st?.signedIn && fresh ? await twinOf(id, st.who, argv[0]!) : null;
        if (twin && live(l.view)) { await logout(id, argv[0]); end(l, "failed", alreadyAdded(twin)); }
        else if (st?.signedIn) { markLogin(id, undefined, dir); end(l, "done"); } else end(l, "failed", code === 0 ? "The CLI did not report a sign-in for this account" : "the sign-in did not finish");
      }
      if (live(l.view)) end(l, "failed", "the sign-in ended without a token");
      l.pid = null; cleanup();
    });
  } catch { end(l, "failed", "could not start sign-in"); try { tty.close(); } catch {} screen.dispose(); if (!normal) rmSync(dir, { recursive: true, force: true }); else if (fresh) rmSync(accountDir(DEFAULT_PROVIDER, id), { recursive: true, force: true }); }
  for (let n = 0; n < 120 && l.view.state === "starting"; n++) await Bun.sleep(100);
  return view(l);
}
export function accountSignin(id: string): View { const l = running.get(id); if (!l) throw new AccountError("no sign-in", 404); return view(l); }
export function accountSigninCode(id: string, code: unknown): View { const l = running.get(id); if (!l) throw new AccountError("no sign-in", 404); if (!live(l.view) || !l.view.needsCode || typeof code !== "string" || !code.trim() || /[\r\n]/.test(code)) throw new AccountError("code is not expected", 422); l.view.needsCode = false; l.codeSent = true; l.tty.write(code.trim()); setTimeout(() => { try { l.tty.write("\r"); } catch { /* ended */ } }, 400); return view(l); } // the code, then Enter on its own: a terminal app reads one write as a paste and does not submit it
export function cancelAccountSignin(id: string): View { const l = running.get(id); if (!l) throw new AccountError("no sign-in", 404); end(l, "cancelled"); return view(l); }
