// The router's second step (AGENT-1289): the picker's tier becomes ranked provider/account/model suggestions over the provider snapshot.
// Names no provider: kinds, accounts, windows and models come from the snapshot; the owner's provider_order is data in model-routing.json.
// Rank key, in order: (1) the account is not stopped; (2) the model size equals the tier, else the nearest size up, then down;
// (3) the provider's mode (normal, careful, eco); (4) the place in provider_order (absent: the default provider first);
// (5) the most real room (plan layer, src/net/planRoom.ts: plan size x room under the stop line, tightest of 5-hour and weekly; it also caps the size), else percent room; (6) known lower output price, then family slot.
// Fallback: a signed-out or reserve provider, or one with every account stopped, is out with its reason; no candidate left throws RouteBlocked.
import { join } from "node:path";
import { EFFORTS } from "../core/efforts";
import { runLater } from "../core/run";
import { DEFAULT_PROVIDER, runtimes } from "../runtime";
import { labelOf } from "../runtime/providerMeta";
import { SIZES, type Size } from "../runtime/types";
import { listAccounts } from "./accounts";
import { refreshProviderSignIns } from "./connections/providers";
import { RouteBlocked } from "./autoroute";
import { providerSnapshot, type Snapshot, type SnapshotAccount, type SnapshotModel, type SnapshotProvider } from "./providerSnapshot";
import { realRoom, type PlanData } from "./planRoom";
import { CONFIG_PATH, ecoTiers, LIMIT_FILE, planData, providerOrder, readConfig, SCRIPTS, stopLines } from "./routing";

/** One per connected provider, from pick-model.sh --mode-json on that provider's windows. */
export type ProviderMode = "normal" | "careful" | "eco" | "reserve";

export interface Suggestion {
  provider: string;        // Runtime kind
  account: string;         // account id ("main" when the provider has one)
  model: string;           // model id from Runtime.models()
  effort: string | null;   // clamped to the model's efforts; null when it takes none
  tier: Size;              // the tier asked for
  reason: string;          // one line: why this one (and what fell back)
}

export interface RankInput {
  tier: Size;
  standardTier?: Size;
  effort: string | null;
  snapshot: Snapshot;
  modes: Record<string, ProviderMode>;   // key: provider kind; a missing kind counts as "normal"
  order?: string[];                      // provider_order from config/model-routing.json
  plans?: PlanData;                      // plans + size_min_room: real room per account and the biggest size it may run (absent: percent room, no cap)
}

const MODE_RANK: Record<ProviderMode, number> = { normal: 0, careful: 1, eco: 2, reserve: 3 };
const label = (kind: string) => labelOf(runtimes().find((r) => r.kind === kind) ?? { kind });

/** How far a size is from the tier: 0 the same, then one up, one down, two up, two down... */
const distance = (size: Size, tier: Size) => { const d = SIZES.indexOf(size) - SIZES.indexOf(tier); return d === 0 ? 0 : d > 0 ? 2 * d - 1 : -2 * d; };
const price = (m: SnapshotModel) => m.price?.out ?? Infinity;
const cmp = (a: number[], b: number[]) => { for (let k = 0; k < a.length; k++) { if (a[k]! < b[k]!) return -1; if (a[k]! > b[k]!) return 1; } return 0; };
const costKey = (m: SnapshotModel) => [price(m), m.slot ?? Infinity];

/** The model of a provider for a tier: the nearest size (up before down), then the lower output price. */
function modelFor(models: SnapshotModel[], tier: Size): SnapshotModel | null {
  return [...models].sort((a, b) => cmp([distance(a.size, tier), ...costKey(a)], [distance(b.size, tier), ...costKey(b)]))[0] ?? null;
}

/** The same tier-to-model selection for each connected provider shown by the Routing page. */
export function tierModels(snapshot: Snapshot): Record<Size, { provider: string; model: string }[]> {
  return Object.fromEntries(SIZES.map((tier) => [tier, snapshot.providers.filter((p) => p.connected).flatMap((p) => {
    const model = modelFor(p.models, tier);
    return model ? [{ provider: p.kind, model: model.id }] : [];
  })])) as Record<Size, { provider: string; model: string }[]>;
}

/** The effort a launch passes: the pick when the model takes it, else the nearest level at or below it (the lowest when all are above); null for a model with none.
 *  The rule of effortFor (src/runtime/modelInfo.ts), on the snapshot's effort list. */
function clampEffort(effort: string | null, own: string[]): string | null {
  if (!own.length) return null;
  if (!effort || own.includes(effort)) return effort ?? own[0]!;
  const at = EFFORTS.indexOf(effort);
  return [...own].reverse().find((e) => EFFORTS.indexOf(e) <= at) ?? own[0]!;
}

/** The room of an account: the least (stop line - used %) over its windows; an account with no windows has the whole line. */
function roomOf(a: SnapshotAccount, lines: { five_hour: number; seven_day: number }): number {
  return Math.min(100, ...a.windows.map((w) => (w.hours >= 24 ? lines.seven_day : lines.five_hour) - w.pct));
}

/** Best first. Throws RouteBlocked (src/net/autoroute.ts) with one reason per provider when no candidate is left. */
export function rankModels(i: RankInput): Suggestion[] {
  const order = i.order?.length ? i.order : [DEFAULT_PROVIDER];
  const place = (kind: string) => { const n = order.indexOf(kind); return n < 0 ? order.length : n; };
  const lines = stopLines(undefined, i.snapshot.at / 1000);
  let eco: Size | null = null; // read only when a provider is in eco
  const out: (Suggestion & { key: number[] })[] = [], reasons: string[] = [];
  for (const p of i.snapshot.providers as SnapshotProvider[]) {
    const name = label(p.kind), mode = i.modes[p.kind] ?? "normal";
    // a read that threw also leaves the provider unconnected: say which (design (c) 1 and 5)
    if (!p.connected) { reasons.push(p.accounts.some((a) => a.stopped === "no reading") ? `${name}: no reading` : `${name} signed out`); continue; }
    if (mode === "reserve") { reasons.push(`${name} is in reserve mode`); continue; }
    const open = p.accounts.filter((a) => !a.stopped);
    if (!open.length) { reasons.push(`${name}: ${[...new Set(p.accounts.map((a) => a.stopped))].join("; ") || "no account"}`); continue; }
    const notes: string[] = [];
    const requested = p.routingPriority === "balance" ? i.standardTier ?? i.tier : i.tier;
    let want = requested;
    if (mode === "eco") {
      eco ??= ecoTiers(readConfig()).builder;
      if (SIZES.indexOf(want) > SIZES.indexOf(eco)) { want = eco; notes.push(`eco on ${name} caps ${requested} to ${eco}`); }
    }
    if (!modelFor(p.models, want)) { reasons.push(`${name} has no model with a size`); continue; }
    for (const a of open) {
      // the plan layer: the account's plan and its tightest window (5-hour or weekly) give its real room, which caps the size it may run now
      const own: string[] = [];
      let size = want, room = roomOf(a, lines), roomText = `room ${Math.round(room)}%`;
      if (a.unread) { // no reading yet: last in line and small only, so its first agent brings the numbers without spending blind
        room = -1; roomText = `no reading yet (${a.unread})`;
        if (SIZES.indexOf(size) > 0) { own.push(`no reading: ${size} runs as small`); size = SIZES[0]!; }
      } else if (i.plans) {
        const r = realRoom(i.plans, p.kind, a, lines);
        room = r.room; roomText = `plan ${a.plan ?? "unknown"} (${r.plan.known ? "" : "not in table, "}week ${r.plan.week}), real room ${r.room.toFixed(2)} by ${r.window}`;
        if (SIZES.indexOf(size) > SIZES.indexOf(r.maxSize)) { own.push(`room allows ${r.maxSize}, not ${size}`); size = r.maxSize; }
      }
      const m = modelFor(p.models, size)!;
      if (m.size !== size) own.push(`no ${size} model on ${name}, ${m.size} used`);
      out.push({ provider: p.kind, account: a.id, model: m.id, effort: clampEffort(i.effort, m.efforts), tier: requested,
        reason: [`${m.size} on ${name} (${mode}), account ${a.id}, ${roomText}`, ...notes, ...own].join("; "),
        key: [distance(m.size, requested), MODE_RANK[mode], place(p.kind), -room, ...costKey(m)] });
    }
  }
  if (!out.length) throw new RouteBlocked(`no provider can run a ${i.tier} job: ${reasons.join("; ")}`, reasons);
  return out.sort((a, b) => cmp(a.key, b.key)).map(({ key: _k, ...s }) => s);
}

/** The --windows argument of one account: only the 5-hour and the weekly windows have a pace in the picker; others only meet their stop line. */
function windowsArg(a: SnapshotAccount, now: number): string {
  return a.windows.flatMap((w) => {
    const key = w.hours === 5 ? "five_hour" : w.hours === 168 ? "seven_day" : null;
    return key ? [`${key}=${w.pct}${w.resetsAt ? `/${Math.max(0, (w.resetsAt - now) / 3_600_000)}` : ""}`] : [];
  }).join(",");
}

/** One mode per connected provider: pick-model.sh --mode-json on the windows of its account with the most room (another account takes
 *  the work when one is full). A failed run counts as normal; the stop lines still apply through the snapshot. */
export async function providerModes(snapshot: Snapshot, now = snapshot.at): Promise<Record<string, ProviderMode>> {
  const lines = stopLines(undefined, now / 1000), out: Record<string, ProviderMode> = {};
  await Promise.all(snapshot.providers.filter((p) => p.connected).map(async (p) => {
    const best = p.accounts.filter((a) => !a.stopped).sort((a, b) => roomOf(b, lines) - roomOf(a, lines))[0] ?? p.accounts[0];
    const arg = best ? windowsArg(best, now) : "";
    const r = await runLater(["bash", join(SCRIPTS(), "pick-model.sh"), "--mode-json", ...(arg ? ["--windows", arg] : ["--usage", "0"])],
      { env: { ...process.env, MODEL_ROUTING_FILE: CONFIG_PATH(), AGENTNET_USAGE_LIMIT_FILE: LIMIT_FILE() } });
    let mode: ProviderMode = "normal";
    try { const m = JSON.parse(r.out).mode; if (r.code === 0 && m in MODE_RANK) mode = m; } catch { /* the picker is missing or broken: normal */ }
    out[p.kind] = mode;
  }));
  return out;
}

/** Each connected provider reads its windows now (the owner: read them whenever a model is asked for), all at once, at most ~10 s each;
 *  a read that fails leaves the last kept reading in place. */
async function refreshWindows(): Promise<void> {
  await Promise.all(runtimes().filter((r) => r.caps.accountWindows && r.refreshAccount).map(async (r) => { const ids = listAccounts(r.kind).map((a) => a.id); await Promise.all([r.refreshAccount!(ids).catch(() => {}), refreshProviderSignIns(r.kind, ids).catch(() => {})]); }));
}
/** Reads snapshot, modes and order itself: the one call routes.ts makes. Same result and same throw as rankModels. */
export async function suggest(tier: Size, effort: string | null, now = Date.now(), standardTier?: Size): Promise<Suggestion[]> {
  await refreshWindows();
  const snapshot = providerSnapshot(Date.now());
  return rankModels({ tier, standardTier, effort, snapshot, modes: await providerModes(snapshot, now), order: providerOrder(readConfig()), plans: planData(readConfig()) });
}
