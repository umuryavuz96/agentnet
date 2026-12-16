// The words and gauges of a token account on Connections (AGENT-1308): the accounts a pasted token signs in, each with its own plan and windows.
// Nothing here names a provider.
import { gaugesOf, type Gauge } from "./providerUsage";
/** One account's room, as GET /v1/accounts gives it (src/net/accounts.ts AccountUsage). `usage` null: the server could not read it. */
export interface TokenAccountUsage { plan: string | null; readAt: number | null; stopped: string | null; /** no reading yet: why; the account still takes small jobs */ unread?: string; windows: { kind: string; hours: number; pct: number; resetsAt: number | null }[] }
export interface TokenAccount { id: string; added: number; agents: number; usage: TokenAccountUsage | null }
/** The gauges of one account: its windows, through the same gauge model the Usage tab uses. */
export const accountGauges = (a: Pick<TokenAccount, "id" | "usage">, now = Date.now()): Gauge[] =>
  gaugesOf({ kind: a.id, label: a.id, connected: true, caps: { accountWindows: true, requestCounter: false }, requests: null, tokens: { input: 0, cachedInput: 0, output: 0 }, costUsd: null, agents: 0,
    windows: (a.usage?.windows ?? []).map((w) => ({ key: w.kind, label: w.kind, pct: w.pct, resetsAt: w.resetsAt })) }, now);
/** The line when an account has no gauges: the server's reason, else a plain "no reading yet" (never a made-up number). */
export const noReading = (a: Pick<TokenAccount, "usage">): string => (a.usage?.stopped ? a.usage.stopped : a.usage?.unread ? "No reading yet: its first agent brings the numbers" : "No reading yet");
/** "Max plan" or null when the server names no plan. */
export const planWord = (a: Pick<TokenAccount, "usage">): string | null => (a.usage?.plan ? `${a.usage.plan[0]!.toUpperCase()}${a.usage.plan.slice(1)} plan` : null);
