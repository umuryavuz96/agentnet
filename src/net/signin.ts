// Is Claude Code signed in? Asked of Claude Code itself (`claude auth status`: JSON, exit 0 or 1) for the config folder the
// director will use. agentnet never reads or prints a token here, and keeps only a few fields of the answer (the sign-in
// state and the plan name; no email or organisation).
// signedIn: false only when Claude Code says so (or its login expired). Anything agentnet cannot read (claude missing, an old
// version, a hang) is null = unknown, which never blocks a director start.
import { held } from "../core/slowLog";
import { logEvent } from "../core/logger";

export interface SignIn { signedIn: boolean | null; authMethod: string | null; loginExpiresAt: number | null; error: string | null; plan?: string }

export const NOT_SIGNED_IN = "Claude Code is not signed in. Sign in with `claude auth login`, then Retry.";
export const EXPIRED = "The Claude Code login has expired. Sign in with `claude auth login`, then Retry.";
/** What a launch that failed for the sign-in says once Claude Code is signed in. */
export const SIGNED_IN_NOW = "Claude Code is signed in now. Retry to start the director.";
const MISSING = "Claude Code (claude) is not installed.";
const UNREADABLE = "Could not check the Claude Code sign-in (`claude auth status` gave no answer).";
export const CHECK_TIMEOUT_MS = 10_000, WATCH_MS = 60_000, SIGNED_IN_WATCH_MS = 300_000;

/** Plan name from `claude auth status`. A "max" subscription on the 20x tier is Ultra; the 5x tier is plain Max. */
export function planName(subscription: string | null | undefined, tier: string | null | undefined): string | null {
  if (!subscription) return null;
  const sub = String(subscription).toLowerCase(), x = /(\d+)x/.exec(String(tier ?? ""))?.[1];
  if (sub === "max") return x === "20" ? "Ultra" : "Max";
  return sub.charAt(0).toUpperCase() + sub.slice(1) + (x ? ` ${x}x` : "");
}

const unknown = (error: string): SignIn => ({ signedIn: null, authMethod: null, loginExpiresAt: null, error });
/** Epoch ms from epoch seconds, epoch ms or a date string; null when there is none. */
const epochMs = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) return v < 1e12 ? v * 1000 : v;
  const t = typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isNaN(t) ? null : t;
};

export function parseAuthStatus(out: string, now = Date.now()): SignIn {
  let j: Record<string, unknown>;
  try { j = JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1)) as Record<string, unknown>; } catch { return unknown(UNREADABLE); }
  if (typeof j.loggedIn !== "boolean") return unknown(UNREADABLE);
  const authMethod = typeof j.authMethod === "string" ? j.authMethod : null, loginExpiresAt = epochMs(j.loginExpiresAt);
  const expired = j.loggedIn && loginExpiresAt !== null && loginExpiresAt <= now;
  const signedIn = j.loggedIn && !expired;
  const str = (v: unknown) => (typeof v === "string" ? v : null), plan = signedIn ? planName(str(j.subscriptionType), str(j.planTier)) : null;
  return { signedIn, authMethod, loginExpiresAt, error: signedIn ? null : expired ? EXPIRED : NOT_SIGNED_IN, ...(plan ? { plan } : {}) };
}

/** Run `command` (a shell line ending in `claude auth status`) and read its answer. */
export async function checkSignIn(command: string, o: { env?: Record<string, string>; timeoutMs?: number } = {}): Promise<SignIn> {
  const env = { ...(process.env as Record<string, string>), ...o.env };
  if (!Bun.which("claude", { PATH: env.PATH ?? "" })) return unknown(MISSING);
  try {
    // Its own process group, killed as a whole: Linux sh (dash) runs claude as a child, which would outlive the shell and hold the pipe open.
    const p = Bun.spawn(["sh", "-c", command], { env, detached: true, stdin: "ignore", stdout: "pipe", stderr: "ignore" });
    const t = setTimeout(() => { try { process.kill(-p.pid, "SIGKILL"); } catch { /* gone */ } }, o.timeoutMs ?? CHECK_TIMEOUT_MS);
    const out = await new Response(p.stdout).text();
    await p.exited; clearTimeout(t);
    return parseAuthStatus(out);
  } catch { return unknown(UNREADABLE); }
}

/** One state for each sign-in that is asked about; "" is the director's, any other key names one that agents use (needs.ts). */
interface State { last: SignIn | null; inflight: Promise<SignIn> | null; checkedAt: number; outAt: number | null }
const states = new Map<string, State>();
const of = (key: string): State => states.get(key) ?? states.set(key, { last: null, inflight: null, checkedAt: 0, outAt: null }).get(key)!;
/** The newest answer; null before the first check. */
export const lastSignIn = (key = ""): SignIn | null => of(key).last;
/** Every check asks again after WATCH_MS while not signed in, and after SIGNED_IN_WATCH_MS once it is (a sign-out is seen too). */
export const signInDue = (key: string, now: number, signedInMs = SIGNED_IN_WATCH_MS): boolean => of(key).last?.signedIn !== true || now - of(key).checkedAt >= signedInMs;
/** A check that is running now, if any (the first page load waits for it). */
export const pendingSignIn = (): Promise<SignIn> | null => of("").inflight;
/** Epoch ms of the last check that said "not signed in"; usage readings from before it belong to that login. */
export const signedOutAt = (): number | null => of("").outAt;
/** Ask again. Callers during a running check share it. */
export function refreshSignIn(run: () => Promise<SignIn>, now: () => number = Date.now, key = ""): Promise<SignIn> {
  const s = of(key);
  return (s.inflight ??= run().then((r) => {
    if (r.signedIn !== s.last?.signedIn) logEvent(r.signedIn === false ? "warn" : "info", "claude sign-in", { signedIn: r.signedIn, authMethod: r.authMethod });
    s.checkedAt = now(); if (r.signedIn === false) s.outAt = s.checkedAt;
    return (s.last = r);
  }).finally(() => { s.inflight = null; }));
}
/** One check now, then one every `everyMs` while not signed in and every `signedInMs` after (a sign-out is seen too). Returns a stop function. */
export function startSignInWatch(run: () => Promise<SignIn>, everyMs = WATCH_MS, signedInMs = SIGNED_IN_WATCH_MS): () => void {
  const tick = () => { void held("tick sign-in", () => refreshSignIn(run)).catch(() => { /* next tick */ }); };
  tick();
  const timer = setInterval(() => { if (signInDue("", Date.now(), signedInMs)) tick(); }, everyMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
export const _resetSignIn = (): void => states.clear();
