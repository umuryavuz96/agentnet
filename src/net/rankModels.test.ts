// AGENT-1289 job 3: rankModels() turns the picker's tier into ranked provider/account/model suggestions from the snapshot.
// Hand-made snapshots: no real account, no real adapter. The default provider stands for the first CLI, "codex" for a second one.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const d = mkdtempSync(join(tmpdir(), "an-rank-"));
process.env.AGENTNET_HOME ??= d;
const keep = { routing: process.env.AGENTNET_ROUTING_FILE, limit: process.env.AGENTNET_USAGE_LIMIT_FILE };
beforeAll(() => { process.env.AGENTNET_ROUTING_FILE = join(d, "model-routing.json"); process.env.AGENTNET_USAGE_LIMIT_FILE = join(d, "none.json"); writeFileSync(join(d, "model-routing.json"), "{}"); });
afterAll(() => {
  for (const [k, v] of [["AGENTNET_ROUTING_FILE", keep.routing], ["AGENTNET_USAGE_LIMIT_FILE", keep.limit]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v;
});

const { rankModels, providerModes, tierModels } = await import("./rankModels");
const { RouteBlocked } = await import("./autoroute");
const { DEFAULT_PROVIDER } = await import("../runtime");
const { providerSnapshot } = await import("./providerSnapshot");
const { apiRuntime } = await import("../runtime/api");
type Snapshot = import("./providerSnapshot").Snapshot;
type SnapshotProvider = import("./providerSnapshot").SnapshotProvider;
type Runtime = import("../runtime").Runtime;

const NOW = 1_000_000_000_000;
const MAIN = DEFAULT_PROVIDER, OTHER = "codex";
const win = (pct: number, hours = 168) => ({ kind: hours === 5 ? "5-hour" : "Weekly", hours, pct, resetsAt: NOW + 3600_000 });
const acct = (id: string, pct: number, stopped: string | null = null) => ({ id, plan: null, readAt: NOW, stopped, windows: [win(pct)] });
const sizes = (kind: string) => ([["small", 1], ["medium", 5], ["big", 20]] as const).map(([size, out]) => ({ id: `${kind}-${size}`, size, efforts: ["low", "medium", "high"], price: { in: out / 5, out } }));
const prov = (kind: string, o: Partial<SnapshotProvider> = {}): SnapshotProvider => ({ kind, connected: true, accounts: [acct("main", 10)], models: sizes(kind), ...o });
const snap = (...providers: SnapshotProvider[]): Snapshot => ({ at: NOW, providers });
const top = (s: { provider: string; account: string; model: string }[]) => s.map((x) => `${x.provider}/${x.account}/${x.model}`);

test("unpriced models use family slot, and a known price beats an unknown price", () => {
  const astra = { id: "gpt-6.3-astra", size: "big" as const, efforts: [], price: null, slot: 5 };
  const sol = { id: "gpt-6.2-sol", size: "big" as const, efforts: [], price: null, slot: 4 };
  const choose = (models: SnapshotProvider["models"]) => rankModels({ tier: "big", effort: null, snapshot: snap(prov(OTHER, { models })), modes: {} })[0]!.model;
  expect(choose([astra, sol])).toBe("gpt-6.2-sol");
  expect(tierModels(snap(prov(OTHER, { models: [astra, sol] }))).big[0]!.model).toBe("gpt-6.2-sol");
  const priced = { ...astra, id: "priced", price: { in: 1, out: 10 } };
  expect(choose([sol, priced])).toBe("priced");
});

test("the default provider at reserve and another with room: the other provider's big model comes first", () => {
  const s = rankModels({ tier: "big", effort: "high", snapshot: snap(prov(MAIN), prov(OTHER)), modes: { [MAIN]: "reserve", [OTHER]: "normal" } });
  expect(top(s)).toEqual([`${OTHER}/main/${OTHER}-big`]);
  expect(s[0]).toMatchObject({ provider: OTHER, account: "main", model: `${OTHER}-big`, effort: "high", tier: "big" });
  expect(s[0]!.reason).toContain("big");
});

test("both providers stopped: RouteBlocked with one reason per provider", () => {
  const sn = snap(prov(MAIN, { accounts: [acct("main", 97, "Weekly 97% >= its stop line 95")] }), prov(OTHER));
  let err: unknown = null;
  try { rankModels({ tier: "big", effort: "high", snapshot: sn, modes: { [OTHER]: "reserve" } }); } catch (e) { err = e; }
  expect(err).toBeInstanceOf(RouteBlocked);
  const r = (err as InstanceType<typeof RouteBlocked>).reasons;
  expect(r).toHaveLength(2);
  expect(r[0]).toContain("97%"); expect(r[1]).toContain("reserve");
});

test("eco on the default provider does not cap the other provider: its big model stays", () => {
  const s = rankModels({ tier: "big", effort: "high", snapshot: snap(prov(MAIN), prov(OTHER)), modes: { [MAIN]: "eco", [OTHER]: "normal" } });
  expect(s[0]).toMatchObject({ provider: OTHER, model: `${OTHER}-big`, tier: "big" });
  // the default provider still answers, capped to the eco tier of the config (shipped: medium), with the cap in its reason
  const main = s.find((x) => x.provider === MAIN)!;
  expect(main.model).toBe(`${MAIN}-medium`); expect(main.reason).toContain("eco");
});

test("both normal: provider_order decides; a kind not in the list comes after the listed ones", () => {
  const sn = snap(prov(MAIN), prov(OTHER), prov("third"));
  expect(top(rankModels({ tier: "medium", effort: "medium", snapshot: sn, modes: {}, order: [OTHER, MAIN] })).map((x) => x.split("/")[0])).toEqual([OTHER, MAIN, "third"]);
  expect(rankModels({ tier: "medium", effort: "medium", snapshot: sn, modes: {}, order: ["third"] })[0]!.provider).toBe("third");
});

test("no provider_order: the default provider comes first, then the rest", () => {
  const sn = snap(prov(OTHER), prov(MAIN));
  expect(rankModels({ tier: "medium", effort: "medium", snapshot: sn, modes: {} }).map((x) => x.provider)).toEqual([MAIN, OTHER]);
  expect(rankModels({ tier: "medium", effort: "medium", snapshot: sn, modes: {}, order: [] }).map((x) => x.provider)).toEqual([MAIN, OTHER]);
});

test("the mode ranks before the order; the size ranks before the mode", () => {
  const sn = snap(prov(MAIN), prov(OTHER));
  expect(rankModels({ tier: "medium", effort: "low", snapshot: sn, modes: { [MAIN]: "careful" } })[0]!.provider).toBe(OTHER);
  // eco caps the default provider to medium: the other provider has the exact big size, so it wins also when it is careful
  expect(rankModels({ tier: "big", effort: "low", snapshot: sn, modes: { [MAIN]: "eco", [OTHER]: "careful" } })[0]!.provider).toBe(OTHER);
});

test("an account at its stop line is out; another account of the same provider with room takes its place, most room first", () => {
  const sn = snap(prov(MAIN, { accounts: [acct("a", 96, "Weekly 96% >= its stop line 95"), acct("b", 70), acct("c", 20)] }));
  expect(top(rankModels({ tier: "big", effort: "high", snapshot: sn, modes: {} }))).toEqual([`${MAIN}/c/${MAIN}-big`, `${MAIN}/b/${MAIN}-big`]);
});

test("no model of the tier: the nearest size up, then down, with the reason", () => {
  const only = (kind: string, ...keep: string[]) => prov(kind, { models: sizes(kind).filter((m) => keep.includes(m.size)) });
  const up = rankModels({ tier: "small", effort: "low", snapshot: snap(only(MAIN, "medium", "big")), modes: {} })[0]!;
  expect(up.model).toBe(`${MAIN}-medium`); expect(up.reason).toContain("no small model");
  expect(rankModels({ tier: "top", effort: "low", snapshot: snap(only(MAIN, "small", "big")), modes: {} })[0]!.model).toBe(`${MAIN}-big`);
  // the exact size on another provider ranks before a nearest size
  expect(rankModels({ tier: "small", effort: "low", snapshot: snap(only(MAIN, "medium"), prov(OTHER)), modes: {} })[0]!.provider).toBe(OTHER);
});

test("signed out: not a candidate, and the reason says so", () => {
  let err: unknown = null;
  try { rankModels({ tier: "big", effort: "high", snapshot: snap(prov(OTHER, { connected: false })), modes: {} }); } catch (e) { err = e; }
  expect((err as InstanceType<typeof RouteBlocked>).reasons[0]).toContain("signed out");
});

test("the effort is clamped to the model's efforts; a model with none gets null; the lower price breaks a tie", () => {
  const m = (id: string, out: number, efforts: string[]) => ({ id, size: "big" as const, efforts, price: { in: 1, out } });
  const sn = snap(prov(MAIN, { models: [m("dear", 30, ["low", "medium"]), m("cheap", 10, [])] }));
  const s = rankModels({ tier: "big", effort: "high", snapshot: sn, modes: {} });
  expect([s[0]!.model, s[0]!.effort]).toEqual(["cheap", null]);
  const one = rankModels({ tier: "big", effort: "high", snapshot: snap(prov(MAIN, { models: [m("dear", 30, ["low", "medium"])] })), modes: {} })[0]!;
  expect(one.effort).toBe("medium");
});

test("a provider whose reading throws is out with 'no reading'; the others still rank", () => {
  const base = apiRuntime({ config: () => null });
  const models = (kind: string) => () => [{ match: kind, id: `${kind}-big`, size: "big", slot: 4, efforts: ["high"] }] as unknown as ReturnType<Runtime["models"]>;
  const ok = (kind: string): Runtime => ({ ...base, kind, caps: { ...base.caps, accountWindows: true }, models: models(kind),
    account: () => ({ windows: [{ key: "w", pct: 10, resetsAt: NOW / 1000 + 3600, hours: 168 }], readAt: NOW / 1000, source: "fake", reason: null, plan: null, noSessionLimit: false }) });
  const bad: Runtime = { ...ok("broken"), account: () => { throw new Error("boom"); } };
  const sn = providerSnapshot(NOW, [bad, ok("fine")]);
  expect(sn.providers[1]!.models[0]!.slot).toBe(4);
  const s = rankModels({ tier: "big", effort: "high", snapshot: sn, modes: {} });
  expect(top(s)).toEqual(["fine/main/fine-big"]);
  let err: unknown = null;
  try { rankModels({ tier: "big", effort: "high", snapshot: providerSnapshot(NOW, [bad]), modes: {} }); } catch (e) { err = e; }
  expect((err as InstanceType<typeof RouteBlocked>).reasons[0]).toContain("no reading");
});

test("modes per provider come from pick-model.sh --mode-json on that provider's own windows", async () => {
  // a week with 120 h left: H = (95 - pct) / (95 x 120 / 168): 10% gives 1.25 (normal), 60% gives 0.52 (eco)
  const wk = (pct: number) => ({ id: "main", plan: null, readAt: NOW, stopped: null, windows: [{ kind: "Weekly", hours: 168, pct, resetsAt: NOW + 120 * 3600_000 }] });
  const sn = snap(prov(MAIN, { accounts: [wk(10)] }), prov(OTHER, { accounts: [wk(60)] }), prov("off", { connected: false }));
  const m = await providerModes(sn, NOW);
  expect(m[MAIN]).toBe("normal"); expect(m[OTHER]).toBe("eco"); expect(m.off).toBeUndefined();
});

test("an old user file with the eco cap 'opus' migrates to big: eco caps a top job to big", () => {
  writeFileSync(join(d, "model-routing.json"), JSON.stringify({ usage: { modes: { eco: { builder_max_model: { value: "opus" } } } } }));
  try {
    const four = (kind: string) => prov(kind, { models: [...sizes(kind), { id: `${kind}-top`, size: "top", efforts: ["high"], price: { in: 10, out: 50 } }] });
    const s = rankModels({ tier: "top", effort: "high", snapshot: snap(four(MAIN)), modes: { [MAIN]: "eco" } });
    expect(s[0]!.model).toBe(`${MAIN}-big`); expect(s[0]!.reason).toContain("caps top to big");
  } finally { writeFileSync(join(d, "model-routing.json"), "{}"); }
});

test("tier mappings list each connected provider using the router's nearest model", async () => {
  const { tierModels } = await import("./rankModels");
  const sn = snap(prov(MAIN), prov(OTHER, { connected: false }));
  expect(tierModels(sn).medium).toEqual([{ provider: MAIN, model: `${MAIN}-medium` }]);
});

test("a plan cap (plan_max_size) keeps a small plan off the biggest model, so a roomier account's big model ranks first", () => {
  const plus = { ...acct("main", 10), plan: "Plus" };
  const caps = { plus: "medium" as const };
  // alone: the plus account runs a big job on its medium model
  const one = rankModels({ tier: "big", effort: null, snapshot: snap(prov(OTHER, { accounts: [plus] })), modes: {}, planCaps: caps });
  expect(top(one)).toEqual([`${OTHER}/main/${OTHER}-medium`]);
  expect(one[0]!.reason).toContain("plan Plus caps big to medium");
  // with another provider after it in the order: the big model elsewhere wins on size
  const both = rankModels({ tier: "big", effort: null, snapshot: snap(prov(OTHER, { accounts: [plus] }), prov(MAIN)), modes: {}, order: [OTHER, MAIN], planCaps: caps });
  expect(top(both)[0]).toBe(`${MAIN}/main/${MAIN}-big`);
  // a medium job is not touched by a medium cap
  expect(top(rankModels({ tier: "medium", effort: null, snapshot: snap(prov(OTHER, { accounts: [plus] })), modes: {}, planCaps: caps }))).toEqual([`${OTHER}/main/${OTHER}-medium`]);
});

test("planCaps reads plan=size words and drops bad ones", async () => {
  const { planCaps } = await import("./routing");
  expect(planCaps({ plan_max_size: { value: ["Plus=medium", "free = small", "pro=huge", "nonsense"] } })).toEqual({ plus: "medium", free: "small" });
  expect(planCaps(null)).toEqual({});
});
