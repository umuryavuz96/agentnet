// The router's plan layer (src/net/planRoom.ts) on the shipped plan table: scenarios of real accounts, one pick each.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const d = mkdtempSync(join(tmpdir(), "an-plan-"));
process.env.AGENTNET_HOME ??= d;
const keep = { routing: process.env.AGENTNET_ROUTING_FILE, limit: process.env.AGENTNET_USAGE_LIMIT_FILE };
beforeAll(() => { process.env.AGENTNET_ROUTING_FILE = join(d, "model-routing.json"); process.env.AGENTNET_USAGE_LIMIT_FILE = join(d, "none.json"); writeFileSync(join(d, "model-routing.json"), "{}"); });
afterAll(() => {
  for (const [k, v] of [["AGENTNET_ROUTING_FILE", keep.routing], ["AGENTNET_USAGE_LIMIT_FILE", keep.limit]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v;
});

const { rankModels } = await import("./rankModels");
const { planData, readConfig } = await import("./routing");
const { planSize, realRoom, sizeFor } = await import("./planRoom");
type SnapshotProvider = import("./providerSnapshot").SnapshotProvider;
type SnapshotAccount = import("./providerSnapshot").SnapshotAccount;

const NOW = 1_000_000_000_000, LINES = { five_hour: 95, seven_day: 95 };
const W = (hours: number, pct: number) => ({ kind: hours === 5 ? "5-hour" : "Weekly", hours, pct, resetsAt: NOW + 3600_000 });
const acct = (plan: string | null, ...windows: ReturnType<typeof W>[]): SnapshotAccount => ({ id: "main", plan, readAt: NOW, stopped: null, windows });
const m = (id: string, size: "small" | "medium" | "big" | "top", out: number | null) => ({ id, size, efforts: [], price: out === null ? null : { in: out / 5, out } });
const CLAUDE = [m("fable", "top", 50), m("opus", "big", 20), m("sonnet", "medium", 10), m("haiku", "small", 0.5)];
const CODEX = [m("astra", "big", null), m("sol", "big", null), m("terra", "medium", null), m("luna", "small", 0.5)];
const claude = (a: SnapshotAccount): SnapshotProvider => ({ kind: "claude-code", connected: true, accounts: [a], models: CLAUDE });
const codex = (a: SnapshotAccount): SnapshotProvider => ({ kind: "codex", connected: true, accounts: [a], models: CODEX });
const pick = (tier: "small" | "medium" | "big" | "top", ...providers: SnapshotProvider[]) => {
  const s = rankModels({ tier, effort: null, snapshot: { at: NOW, providers }, modes: {}, order: ["claude-code", "codex"], plans: planData(readConfig()) })[0]!;
  return `${s.provider === "codex" ? "codex" : "claude"}/${s.model}`;
};

test("plan sizes come from the table; an unknown plan uses the default", () => {
  const data = planData(readConfig());
  expect(planSize(data, "claude-code", "Ultra")).toMatchObject({ week: 30, known: true });
  expect(planSize(data, "codex", "plus")).toMatchObject({ week: 1, five_hour: 0.16, known: true });
  expect(planSize(data, "codex", "Pro_20x")).toMatchObject({ week: 20, known: true });
  expect(planSize(data, "codex", "mystery")).toMatchObject({ week: 1, known: false });
});

test("the 5-hour window counts: a fresh Plus week with a nearly full 5-hour window has almost no room", () => {
  const data = planData(readConfig());
  const fresh = realRoom(data, "codex", acct("plus", W(5, 0), W(168, 0)), LINES);
  expect(fresh.window).toBe("5-hour"); expect(fresh.room).toBeCloseTo(0.152, 3); expect(fresh.maxSize).toBe("medium");
  const tight = realRoom(data, "codex", acct("plus", W(5, 80), W(168, 10)), LINES);
  expect(tight.room).toBeCloseTo(0.024, 3); expect(tight.maxSize).toBe("small");
  const weekLow = realRoom(data, "codex", acct("plus", W(5, 0), W(168, 92)), LINES);
  expect(weekLow.window).toBe("Weekly"); expect(weekLow.maxSize).toBe("small");
  expect(sizeFor(data, 0)).toBe("small");
});

test("scenarios: each account falls in the bucket its real room allows", () => {
  // Codex Plus fresh, alone: a big job never reaches astra or sol, it runs terra
  expect(pick("big", codex(acct("plus", W(5, 0), W(168, 0))))).toBe("codex/terra");
  // Codex Plus with its 5-hour window 80% used: luna only
  expect(pick("medium", codex(acct("plus", W(5, 80), W(168, 10))))).toBe("codex/luna");
  // Codex Pro 20x (weekly only): big jobs run a big model
  expect(pick("big", codex(acct("pro 20x", W(168, 30))))).toBe("codex/astra");
  // Claude Ultra at 90% weekly (real room 1.5): big runs opus, top is held back to opus
  expect(pick("big", claude(acct("Ultra", W(168, 90))))).toBe("claude/opus");
  expect(pick("top", claude(acct("Ultra", W(168, 90))))).toBe("claude/opus");
  // Claude Ultra fresh: top runs fable
  expect(pick("top", claude(acct("Ultra", W(168, 10))))).toBe("claude/fable");
  // Claude Pro with a fresh 5-hour window (room 3 x 0.16 x 0.95 = 0.46): big runs opus; at 5-hour 70%: sonnet
  expect(pick("big", claude(acct("pro", W(5, 0), W(168, 20))))).toBe("claude/opus");
  expect(pick("big", claude(acct("pro", W(5, 70), W(168, 20))))).toBe("claude/sonnet");
  // both connected, big job: Ultra at 90% beats a fresh Plus, which cannot run big
  expect(pick("big", claude(acct("Ultra", W(168, 90))), codex(acct("plus", W(5, 0), W(168, 0))))).toBe("claude/opus");
  // both connected, medium job, Codex first in order: Plus with room runs terra
  const s = rankModels({ tier: "medium", effort: null, modes: {}, order: ["codex", "claude-code"], plans: planData(readConfig()),
    snapshot: { at: NOW, providers: [claude(acct("Ultra", W(168, 90))), codex(acct("plus", W(5, 0), W(168, 0)))] } })[0]!;
  expect(s.model).toBe("terra");
  expect(s.reason).toContain("real room 0.15 by 5-hour");
});
