// The words and gauges of a token account on Connections (AGENT-1308): the accounts a pasted token signs in, each with its own plan and windows.
// Nothing here names a provider.
import { gaugesOf, type Gauge } from "./providerUsage";
/** One account's room, as GET /v1/accounts gives it (src/net/accounts.ts AccountUsage). `usage` null: the server could not read it. */
export interface TokenAccountUsage { plan: string | null; readAt: number | null; stopped: string | null; /** no reading yet: why; the account still takes small jobs */ unread?: string; windows: { kind: string; hours: number; pct: number; resetsAt: number | null }[] }
export interface TokenAccount { id: string; added: number; agents: number; usage: TokenAccountUsage | null;
  /** "normal": a sign-in Claude Code keeps and renews; "token": a stored setup-token */ login?: "normal" | "token";
  /** a normal sign-in: signed in now (null: not known yet), and when it ends (ms) */ signedIn?: boolean | null; until?: number | null;
  /** false: the sign-in all agents of the provider use; the row has no Remove */ removable?: boolean;
  /** another account of the list that signs in to the same account */ sameAs?: string }
const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
/** The sign-in line of a row: its type, and how long it holds. A setup-token holds one year from when it was added. */
export function loginLine(a: Pick<TokenAccount, "login" | "signedIn" | "until" | "added">, now = Date.now()): { text: string; out: boolean } {
  if (a.login === "normal") {
    if (a.signedIn === false) return { text: "Normal sign-in · signed out", out: true };
    if (a.until && a.until <= now) return { text: `Normal sign-in · ended ${day(a.until)}`, out: true };
    return { text: a.until ? `Normal sign-in · valid until ${day(a.until)}` : "Normal sign-in", out: false };
  }
  const end = a.added ? a.added + 365 * 86_400_000 : 0;
  return end ? { text: `Setup token · valid until ${day(end)}`, out: end <= now } : { text: "Setup token", out: false };
}
/** The gauges of one account: its windows, through the same gauge model the Usage tab uses. */
export const accountGauges = (a: Pick<TokenAccount, "id" | "usage">, now = Date.now()): Gauge[] =>
  gaugesOf({ kind: a.id, label: a.id, connected: true, caps: { accountWindows: true, requestCounter: false }, requests: null, tokens: { input: 0, cachedInput: 0, output: 0 }, costUsd: null, agents: 0,
    windows: (a.usage?.windows ?? []).map((w) => ({ key: w.kind, label: w.kind, pct: w.pct, resetsAt: w.resetsAt })) }, now);
/** The line when an account has no gauges: the server's reason, else a plain "no reading yet" (never a made-up number). */
export const noReading = (a: Pick<TokenAccount, "usage">): string => (a.usage?.stopped ? a.usage.stopped : a.usage?.unread ? "No reading yet: its first agent brings the numbers" : "No reading yet");
/** "Max plan" or null when the server names no plan. */
export const planWord = (a: Pick<TokenAccount, "usage">): string | null => (a.usage?.plan ? `${a.usage.plan[0]!.toUpperCase()}${a.usage.plan.slice(1)} plan` : null);
