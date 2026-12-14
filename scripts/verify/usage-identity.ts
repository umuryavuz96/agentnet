// Same data, same numbers: prints the usage, price and cost figures that the runtime seam touches, from fixed inputs, as JSON
// plus a sha256 of that JSON. Run it on the code before the seam and on the code after it; the two hashes must be equal.
//
//   AGENTNET_HOME=$(mktemp -d) bun scripts/verify/usage-identity.ts [--transcript FILE.jsonl]
//
// It uses only modules that exist on both sides (store, usage, scores, liveCost). It never reads the live data home.
// With --transcript it also prices that Claude Code transcript (read only) through UsageScan; the output holds numbers, no text.
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-ident-"));
process.env.USAGE_DATA_DIR = mkdtempSync(join(tmpdir(), "an-ident-usage-"));
delete process.env.AGENTNET_PRICES_FILE;
const { Database } = await import("bun:sqlite");
const { useDatabase } = await import("../../src/core/db");
const st = await import("../../src/net/store");
const { usageByAgent } = await import("../../src/net/usage");
const { windowCost } = await import("../../src/net/scores");
const { UsageScan } = await import("../../src/runtime/liveCost");
const prices = await import("../../src/core/prices");

useDatabase(new Database(":memory:")); st._reset();
const NOW = 1_800_000_000_000, H = 3600_000;
const spawn = (id: string) => st.emit({ agent: id, type: "AgentSpawned", data: { id, name: id.split("#")[0], gen: 1, model: "claude-sonnet-5-5" }, source: "spawn", ts: NOW - 200 * H });
const turn = (id: string, ago: number, usage: Record<string, unknown>) => st.emit({ agent: id, type: "TurnEnded", data: { usage }, source: "mod", ts: NOW - ago * H });
spawn("a#1"); spawn("b#1"); spawn("c#2");
const m = (model: string, extra: Record<string, unknown> = {}) => ({ input_tokens: 123, output_tokens: 456, cache_read_input_tokens: 7890, cache_creation_input_tokens: 321, model, ...extra });
turn("a#1", 1, m("claude-sonnet-5-5")); turn("a#1", 2, m("claude-opus-5-5", { ephemeral_5m_input_tokens: 200, ephemeral_1h_input_tokens: 121 }));
turn("a#1", 10, m("claude-haiku-5-5")); turn("a#1", 30, m("claude-fable-5-2")); turn("a#1", 200, m("claude-sonnet-5-5")); // 200 h ago: before the week
turn("b#1", 3, m("claude-opus-4-1", { input_tokens: "x", output_tokens: NaN })); turn("b#1", 4, { input_tokens: 5, output_tokens: 6 }); // no model, junk numbers
turn("c#2", 0.5, m("some-unpriced-model")); turn("c#2", 150, m("claude-sonnet-5-5", { cache_creation_input_tokens: 0, ephemeral_1h_input_tokens: 999 }));
st.flush();

const out: Record<string, unknown> = {
  usageByAgent: usageByAgent(NOW),
  windowCost: ["a#1", "b#1", "c#2"].map((id) => windowCost(id, NOW - 400 * H, NOW)),
  costUsd: prices.costUsd([1000, 2000, 3000, 400, 500, 1], { match: "x", in: 3, out: 15 }),
};
{
  // the price table the callers use: the seam's list after the change, loadPrices() before it
  let table: import("../../src/core/prices").ModelPrice[];
  try { table = (await import("../../src/runtime")).allModels(); } catch { table = (prices as unknown as { loadPrices: () => typeof table }).loadPrices(); }
  out.priceFor = ["claude-opus-5-5", "claude-opus-4-1", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2", "zzz"].map((n) => [n, prices.priceFor(n, table)]);
  out.priceRows = table.length;
}

const args = process.argv.slice(2), ti = args.indexOf("--transcript");
const fixture = join(mkdtempSync(join(tmpdir(), "an-ident-tr-")), "t.jsonl");
const rec = (id: string, model: string, usage: Record<string, unknown>, extra: Record<string, unknown> = {}) => JSON.stringify({ type: "assistant", uuid: `u-${id}`, message: { id, model, usage }, ...extra });
writeFileSync(fixture, [
  rec("m1", "claude-sonnet-5-5", { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 300, cache_creation_input_tokens: 40, cache_creation: { ephemeral_5m_input_tokens: 15, ephemeral_1h_input_tokens: 25 } }),
  rec("m1", "claude-sonnet-5-5", { input_tokens: 10, output_tokens: 22, cache_read_input_tokens: 300, cache_creation_input_tokens: 40, cache_creation: { ephemeral_5m_input_tokens: 15, ephemeral_1h_input_tokens: 25 } }), // same id: the last record stands
  rec("m2", "claude-opus-5-5", { input_tokens: 1, output_tokens: 2, cache_read_input_tokens: 3, cache_creation_input_tokens: 4 }),
  rec("m3", "<synthetic>", { input_tokens: 9, output_tokens: 9 }),
  rec("m4", "claude-haiku-5-5", { input_tokens: 50, output_tokens: 60 }, { isSidechain: true }),
].join("\n") + "\n");
const scan = (p: string) => { const s = new UsageScan(p); s.update(); return { read: s.read(), calls: s.calls.size, sums: [...s.calls.values()].map((c) => [c.model, c.tok, c.side]) }; };
out.fixtureTranscript = scan(fixture);
if (ti >= 0 && args[ti + 1]) out.transcript = scan(args[ti + 1]!);

delete (out.usageByAgent as { account?: unknown }).account; // the time of the last status-line reading: not a usage number
const json = JSON.stringify(out, null, 1);
console.log(json);
console.error(`sha256 ${createHash("sha256").update(json).digest("hex")}`);
