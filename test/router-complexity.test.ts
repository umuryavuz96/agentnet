import { expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// The picker (scripts/pick-model.sh): the job's hours, read by scripts/router-complexity.py, pick the model. A named model wins, the risk
// floor and the usage modes stay, and a reader that fails twice gives the config's default tier.
const REPO = resolve(import.meta.dir, "..");
const tmp = (p: string) => mkdtempSync(join(tmpdir(), p));
const brief = join(tmp("an-cx-"), "brief.md");
writeFileSync(brief, "# Brief: a thing\n\nChange `src/a.ts` and `src/b.ts`.\n\n## Steps\n1. Find the cause.\n2. Fix it with a test.\n");
const piece = (n: number) => ({ n, minutes: 30, new_ground: 1, ambiguity: 1 });
const answer = (pieces: number) => JSON.stringify({ structured_output: { pieces: Array.from({ length: pieces }, (_, i) => piece(i + 1)), check: 2 }, usage: {}, total_cost_usd: 0 });
/** A stub `claude`: it appends the prompt to `calls` next to it and prints the answers in turn (the last one again after that). */
function reader(...answers: string[]) {
  const d = tmp("an-cx-bin-"), bin = join(d, "claude");
  answers.forEach((a, i) => writeFileSync(join(d, `a${i + 1}`), a));
  writeFileSync(bin, `#!/bin/sh\nd=$(dirname "$0")\n{ cat; echo; echo ---call---; } >> "$d/calls"\nn=$(grep -c -e ---call--- "$d/calls")\n[ -f "$d/a$n" ] || n=${answers.length}\ncat "$d/a$n"\n`); chmodSync(bin, 0o755);
  return bin;
}
const calls = (bin: string) => (existsSync(join(bin, "..", "calls")) ? readFileSync(join(bin, "..", "calls"), "utf8") : "");
const count = (bin: string) => calls(bin).split("---call---").length - 1;
/** A user's config file: every weight but the intercept is 0, so each piece is 7.5 x 4^intercept minutes (0: 7.5 min, 1: 30 min, 2: 2 h). */
/** The tests set their own g values (limits 1.39 / 0.69 / 0.35 h to the second model), so a refit of the shipped ones does not move them. */
const G = { cost: 2, balance: 4, quality: 8 };
function config(intercept: number, more: Record<string, unknown> = {}) {
  const f = join(tmp("an-cx-cfg-"), "model-routing.json");
  writeFileSync(f, JSON.stringify({ complexity: { weights: { intercept, log2_minutes: 0, new_ground: 0, ambiguity: 0, check: 0, log2_files: 0 }, fail_cost: G, ...more } }));
  return f;
}
function pick(bin: string, cfg: string, more: string[] = ["--brief", brief], home = tmp("an-cx-home-")) {
  const p = Bun.spawnSync(["bash", "scripts/pick-model.sh", "--role", "backend", "--risk", "0", ...(more.includes("--windows") ? [] : ["--usage", "0"]), "--no-log", ...more],
    { cwd: REPO, env: { PATH: process.env.PATH ?? "", HOME: home, AGENTNET_HOME: home, AGENTNET_CLAUDE_BIN: bin, MODEL_ROUTING_FILE: cfg } });
  return { out: p.stdout.toString().trim(), err: p.stderr.toString(), code: p.exitCode };
}
const two = () => reader(answer(2));

test("the hours of the brief's steps pick the model and the effort, and the audit line shows hours and percentile", () => {
  expect(pick(two(), config(2)).out).toMatch(/^mode=normal tier=big model=opus effort=high hours=4 pct=\d+ usage=0 pace=none reason=4h in 2 pieces, priority balance; risk0 backend$/);
  expect(pick(two(), config(1)).out).toMatch(/model=sonnet effort=medium hours=1 /);
  expect(pick(two(), config(0)).out).toMatch(/model=haiku effort=low hours=0\.25 /);
});

test("the limits come from one formula: (cost of the next model - cost) / ((failure rate - failure rate of the next model) x g)", () => {
  const p = Bun.spawnSync(["bash", "scripts/pick-model.sh", "--mode-json", "--usage", "0"], { cwd: REPO, env: { PATH: process.env.PATH ?? "", HOME: tmp("an-cx-home-"), MODEL_ROUTING_FILE: "/nonexistent" } });
  const j = JSON.parse(p.stdout.toString()) as { priority: string; bands: { max_hours: number | null; tier: string; effort: string }[]; limits: Record<string, { max_hours: number | null; tier: string }[]> };
  const cx = JSON.parse(readFileSync(join(REPO, "config", "model-routing.json"), "utf8")).complexity;
  const rate = cx.fail_rate.value, cost = cx.cost.value, g = cx.fail_cost.value[cx.priority.value];
  const lim = (a: string, b: string) => Math.round(((cost[b] - cost[a]) / ((rate[a] - rate[b]) * g)) * 100) / 100;
  expect(j.priority).toBe(cx.priority.value);
  expect(j.bands.map((b) => `${b.tier}/${b.effort}`)).toEqual(["small/low", "medium/medium", "medium/high", "big/medium", "big/high"]);
  expect(j.bands[0]!.max_hours).toBe(lim("small", "medium")); expect(j.bands[2]!.max_hours).toBe(lim("medium", "big")); expect(j.bands[4]!.max_hours).toBeNull();
  // a tier with no failure rate (no paired runs) has no band: it runs only when it is named
  expect(j.bands.some((b) => b.tier === "top")).toBe(false);
  // a higher g (quality) moves every limit down, a lower g (cost) up
  const first = (name: string) => j.limits[name]![0]!.max_hours!;
  expect(first("quality")).toBeLessThan(first("balance")); expect(first("balance")).toBeLessThan(first("cost"));
});

test("the priority is the owner's one control: the same job runs on a stronger model under quality", () => {
  const cx = JSON.parse(readFileSync(join(REPO, "config", "model-routing.json"), "utf8")).complexity;
  const model = (priority: string) => /model=(\w+) effort=(\w+)/.exec(pick(two(), config(1, { priority })).out)!.slice(1, 3).join("/");
  expect(Object.keys(cx.fail_cost.value)).toEqual(["cost", "balance", "quality"]); expect(cx.priority.options).toEqual(["cost", "balance", "quality"]);
  expect([model("cost"), model("balance"), model("quality")]).toEqual(["haiku/low", "sonnet/medium", "sonnet/high"]); // a 1 h job; limits 1.39, 0.69 and 0.35 h
});

test("the reader fails twice: the default tier from the config runs and the audit line says so", () => {
  const bad = reader("not json"), r = pick(bad, config(2));
  expect(r.out).toMatch(/^mode=normal tier=medium model=sonnet effort=medium hours=n\/a pct=n\/a .*reason=reader failed: default; /);
  expect(count(bad)).toBe(2); expect(r.code).toBe(0);
  // the default is a config value
  expect(pick(reader("not json"), config(2, { default: { model: "opus", effort: "low" } })).out).toMatch(/model=opus effort=low hours=n\/a/);
  // no CLI on the machine at all: the same default, no crash
  expect(pick("/nonexistent/claude", config(2)).out).toContain("reader failed: default");
});

test("one failed call is tried again; a text that was read once is not read again", () => {
  const flaky = reader("not json", answer(2)), home = tmp("an-cx-home-");
  expect(pick(flaky, config(2), undefined, home).out).toMatch(/model=opus effort=high hours=4 /);
  expect(count(flaky)).toBe(2);
  expect(pick(flaky, config(2), undefined, home).out).toMatch(/hours=4 /);
  expect(count(flaky)).toBe(2); // the second pick (a plan, then its spawn) took the stored reading: the same hours, no call
});

test("a spawn with no brief: the job and goal text are read as one piece", () => {
  const one = reader(answer(1));
  expect(pick(one, config(2), ["--job", "Rename the settings key", "--goal", "The key is renamed in code and docs"]).out).toMatch(/model=sonnet effort=high hours=2 .*2h in 1 piece,/);
  expect(calls(one)).toContain("Rename the settings key"); expect(calls(one)).toContain("The key is renamed in code and docs"); expect(calls(one)).toContain("1. The whole job.");
  // nothing to read at all: the default tier, and the reader is not called
  const none = reader(answer(1));
  expect(pick(none, config(2), []).out).toMatch(/model=sonnet effort=medium hours=n\/a .*reason=nothing to read: default/);
  expect(count(none)).toBe(0);
});

test("a named model wins over the hours (flag or the owner's words) and keeps the effort the hours gave, at least medium", () => {
  const flag = pick(two(), config(2), ["--brief", brief, "--explicit", "fable"]);
  expect(flag.out).toMatch(/model=fable effort=high hours=4 .*explicit:fable \(the owner wins\)/); expect(flag.err).toContain("explicit model overrode routing: opus -> fable");
  expect(pick(two(), config(0), ["--brief", brief, "--ask", "please use opus for this"]).out).toMatch(/model=opus effort=medium hours=0\.25 /);
});

test("the risk floor stays: a risky job never runs under sonnet/high, an irreversible one never under opus", () => {
  expect(pick(two(), config(0), ["--brief", brief, "--risk", "2"]).out).toMatch(/model=sonnet effort=high hours=0\.25 .*floor:risk>=sonnet; floor:risk>=high/);
  expect(pick(two(), config(0), ["--brief", brief, "--risk", "3"]).out).toMatch(/model=opus .*floor:risk3>=opus/);
  expect(pick(reader("not json"), config(0), ["--brief", brief, "--risk", "3"]).out).toMatch(/model=opus .*reader failed: default.*floor:risk3>=opus/);
});

test("the inputs of the old score do not decide: scope, novelty, expectation words and the role give the same pick", () => {
  const base = pick(two(), config(1)).out;
  expect(pick(two(), config(1), ["--brief", brief, "--scope", "5", "--novelty", "3", "--expect", "high", "--ask", "a proper job, quality first"]).out).toBe(base);
  // no writer floor and no role floor: a small job is a small job for a designer, an architect and a lookup
  for (const r of ["designer", "architect", "lookup"]) expect(pick(two(), config(0), ["--brief", brief, "--role", r]).out).toMatch(new RegExp(`model=haiku effort=low hours=0\\.25 .*risk0 ${r}$`));
});

test("the usage modes stay: careful takes the limits of its own priority and one effort level less, eco caps, reserve refuses", () => {
  const careful = pick(two(), config(1), ["--brief", brief, "--windows", "five_hour=52/2.5"]);
  expect(careful.out).toMatch(/^mode=careful tier=small model=haiku effort=low hours=1 .*priority cost; .*careful:-1 effort/);
  expect(pick(two(), config(2), ["--brief", brief, "--windows", "five_hour=85/2.5"]).out).toMatch(/^mode=eco tier=medium model=sonnet effort=medium hours=4 .*eco:cap medium\/medium/);
  const stop = pick(two(), config(2), ["--brief", brief, "--windows", "five_hour=96/2.5"]);
  expect(stop.code).toBe(2); expect(stop.err).toContain("BLOCKED: reserve mode");
});

test("a config file of the old score system still works: its keys are not read and the hours decide", () => {
  const f = join(tmp("an-cx-cfg-"), "model-routing.json");
  writeFileSync(f, JSON.stringify({ version: 1, points: { scope_step: { value: 1 } }, expect: { high: { value: 3 } }, bands: { value: [{ max_score: null, model: "fable", effort: "high" }] },
    roles: { backend: { points: 5, writes: true, light: false, description: "x", min_model: "fable" }, mine: { points: 1, writes: true, light: false, description: "my own role" } },
    floors: { risk_sonnet_high: { value: 2 }, risk_opus: { value: 3 } }, complexity: { enabled: { value: false }, bands: { value: [] }, weights: { value: { intercept: 0, log2_minutes: 0, new_ground: 0, ambiguity: 0, check: 0, log2_files: 0 } } },
    usage: { modes: { careful: { min_pct: { value: 75 }, opus_min_score: { value: 10 }, allow_fable: { value: false } }, reserve: { min_pct: { value: 90 } } } } }));
  const r = pick(two(), f);
  expect(r.out).toMatch(/model=haiku effort=low hours=0\.25 /); expect(r.err).not.toContain("invalid");
  expect(pick(two(), f, ["--brief", brief, "--role", "mine"]).out).toContain("risk0 mine"); // the last --role wins: a role the user added is still known
});

test("estimate: the steps add up, each one and the job get a place among the public tasks, and the place is display only", () => {
  const cfg = { reader: "haiku", timeout_s: 20, priority: "balance", default: { tier: "medium", effort: "medium" }, fail_rate: { small: 0.96, medium: 0.78, big: 0.61 }, cost: { small: 0.5, medium: 1, big: 2.41 }, fail_cost: { balance: 4 },
    weights: { intercept: 0, log2_minutes: 0.5, new_ground: 0, ambiguity: 0, check: 0, log2_files: 0 } };
  const run = (...more: string[]) => JSON.parse(Bun.spawnSync(["python3", "scripts/router-complexity.py", "estimate", "--brief", brief, "--json", "--cfg", JSON.stringify(cfg), ...more],
    { cwd: REPO, env: { PATH: process.env.PATH ?? "", HOME: tmp("an-cx-home-"), AGENTNET_HOME: tmp("an-cx-home-"), AGENTNET_CLAUDE_BIN: two() } }).stdout.toString());
  const all = run(), one = run("--steps", "2");
  expect(all.pieces.map((p: { text: string }) => p.text)).toEqual(["Find the cause.", "Fix it with a test."]);
  expect(all.files).toBe(2);
  expect(all.hours).toBeCloseTo((all.pieces[0].minutes + all.pieces[1].minutes) / 60, 1);
  expect(one.hours).toBeCloseTo(all.pieces[1].minutes / 60, 1);
  for (const x of [...all.pieces, all]) {
    expect(x.time_band).toMatch(/min$|h$/); expect(x.pct).toBeGreaterThanOrEqual(0); expect(x.pct).toBeLessThanOrEqual(100);
    expect(x.like.length).toBeLessThanOrEqual(2); for (const l of x.like) expect(l).toMatch(/^[a-z0-9_]+: \S+ \(.+\)$/); // source: public task id (its human time label)
  }
  expect(all.pct).toBeGreaterThanOrEqual(Math.max(...all.pieces.map((p: { pct: number }) => p.pct))); // a sum of steps sits at or above its largest step
  expect(all.legend).toContain("display only"); expect(all.legend).toContain("a job is a sum of steps");
  expect(all.pick.tier).toBe(all.bands.find((b: { max_hours: number | null }) => b.max_hours === null || all.hours <= b.max_hours).tier); // from the limits alone
});

test("tiers (AGENT-1289): an old user file keyed by Claude alias migrates (haiku small, sonnet medium, opus big, fable top); model= stays next to tier=", () => {
  const f = join(tmp("an-cx-cfg-"), "model-routing.json");
  writeFileSync(f, JSON.stringify({ complexity: { weights: { value: { intercept: 2, log2_minutes: 0, new_ground: 0, ambiguity: 0, check: 0, log2_files: 0 } }, fail_cost: { value: G },
    fail_rate: { value: { haiku: 0.96, sonnet: 0.78, opus: 0.61 } }, cost: { value: { haiku: 0.5, sonnet: 1, opus: 2.41 } }, default: { value: { model: "opus", effort: "low" } } },
    usage: { modes: { eco: { builder_max_model: { value: "opus" }, light_model: { value: "sonnet" } } } } }));
  const r = pick(two(), f);
  expect(r.err).not.toContain("invalid"); expect(r.out).toMatch(/^mode=normal tier=big model=opus effort=high hours=4 /);
  expect(pick(reader("not json"), f).out).toMatch(/^mode=normal tier=big model=opus effort=low hours=n\/a/); // default.model opus -> default.tier big
  expect(pick(two(), f, ["--brief", brief, "--windows", "five_hour=85/2.5"]).out).toMatch(/^mode=eco tier=big model=opus effort=medium .*eco:cap big\/medium/); // eco cap opus -> big
  expect(pick(two(), f, ["--brief", brief, "--role", "lookup", "--windows", "five_hour=85/2.5"]).out).toMatch(/^mode=eco tier=medium model=sonnet /); // light cap sonnet -> medium
  // a named Claude alias or a tier: both name the tier
  expect(pick(two(), config(0), ["--brief", brief, "--explicit", "top"]).out).toMatch(/^mode=normal tier=top model=fable /);
  expect(pick(two(), config(0), ["--brief", brief, "--explicit", "opus"]).out).toMatch(/^mode=normal tier=big model=opus .*explicit:opus/);
});

test("the public table in the repo holds numbers and public task ids only", () => {
  const t = JSON.parse(readFileSync(join(REPO, "config", "complexity-public.json"), "utf8")) as { tasks: number; sizes: [number, number, [string, string, string][]][] };
  expect(t.sizes.reduce((n, s) => n + s[1], 0)).toBe(t.tasks);
  expect(t.sizes.map((s) => s[0])).toEqual([...t.sizes.map((s) => s[0])].sort((a, b) => a - b));
  for (const s of t.sizes) { expect(s[2].length).toBeLessThanOrEqual(2); for (const e of s[2]) expect(e.join(" ").length).toBeLessThan(120); }
});
