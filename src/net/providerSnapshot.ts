// One read of every provider, account and model, for the router (AGENT-1289). Names no provider: kinds, accounts, windows and models
// come from each Runtime. A read that throws makes that account stopped with "no reading"; the others still count.
import { effortsUpTo } from "../core/efforts";
import { runtimes, type Runtime } from "../runtime";
import { SIZES, type Size } from "../runtime/types";
import { DEFAULT_ACCOUNT, listAccounts } from "./accounts";
import { guardOf, isConnected, windowLabel } from "./providerUsage";
import { lastSignIn } from "./connections/providers";

export interface SnapshotWindow { kind: string; hours: number; pct: number; resetsAt: number | null }
export interface SnapshotAccount { id: string; plan: string | null; readAt: number | null; stopped: string | null; windows: SnapshotWindow[]; /** a second account with no reading yet: why (it routes last, small only) */ unread?: string }
export interface SnapshotModel { id: string; size: Size; efforts: string[]; price: { in: number; out: number } | null; slot?: number }
export interface SnapshotProvider { kind: string; routingPriority?: "balance"; connected: boolean; accounts: SnapshotAccount[]; models: SnapshotModel[] }
export interface Snapshot { at: number; providers: SnapshotProvider[] }

const ms = (s: number | null): number | null => (s === null ? null : s * 1000);

function accountOf(rt: Runtime, id: string, now: number): SnapshotAccount {
  if (!rt.caps.accountWindows || !rt.account) return { id, plan: null, readAt: null, stopped: guardOf(rt, [], now).reason, windows: [] };
  try {
    const a = rt.account(now / 1000, id, true);
    // A second account with no reading still routes, last and small only (rankModels): its first agent's status line brings its numbers.
    // Its reason stays visible as `unread` for the Connections page.
    const unread = id !== DEFAULT_ACCOUNT && !a.windows.length ? a.reason : null;
    const signedOut = rt.connect?.multiAccount && lastSignIn(rt.kind, now, false, id) === false;
    return { id, plan: a.plan, readAt: ms(a.readAt), stopped: signedOut ? "signed out" : guardOf(rt, a.windows, now).reason, ...(unread ? { unread } : {}),
      windows: a.windows.map((w) => ({ kind: windowLabel(w), hours: w.hours, pct: w.pct, resetsAt: w.resetsAt ? w.resetsAt * 1000 : null })) };
  } catch { return { id, plan: null, readAt: null, stopped: "no reading", windows: [] }; }
}

/** The models with an id and a size; a row with no size cannot be ranked and is left out. */
function modelsOf(rt: Runtime): SnapshotModel[] {
  try {
    return rt.models().flatMap((m) => {
      const size = m.size;
      if (!m.id || !size || !SIZES.includes(size)) return [];
      return [{ id: m.id, size, slot: m.slot, efforts: m.efforts ? [...m.efforts] : effortsUpTo(m.effortTop),
        price: typeof m.in === "number" && typeof m.out === "number" ? { in: m.in, out: m.out } : null }];
    });
  } catch { return []; }
}

/** Every provider now: connected, its accounts with windows and stop reason, its models. `now` in ms. */
export function providerSnapshot(now = Date.now(), rts: Runtime[] = runtimes()): Snapshot {
  return { at: now, providers: rts.map((rt) => {
    const ids = listAccounts(rt.kind).map((a) => a.id);
    const accounts = (ids.length ? ids : [DEFAULT_ACCOUNT]).map((id) => accountOf(rt, id, now));
    return { kind: rt.kind, routingPriority: rt.routingPriority, connected: isConnected(rt, now, undefined, true) || accounts.some((a) => a.windows.length > 0 || lastSignIn(rt.kind, now, false, a.id) === true), accounts, models: modelsOf(rt) };
  }) };
}
