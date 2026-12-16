// The Codex adapter (X1+X4): command line round trips, the launch record, the rollout parser on a real (scrubbed) fixture,
// history, tokens and the account window. No real codex, no paid call: the fixture is a trimmed copy of a real rollout.
import { expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { allCodexHomes, CODEX_KIND, codexRuntime, newestLimits } from "./codex";
import { providerDir } from "../core/layout";
import { parseRolloutLine } from "./codexTranscript";
import { resolveRuntime, runtimes } from "./index";
import type { Handle, LaunchPlan, Tok } from "./types";

const FIXTURE = join(import.meta.dir, "..", "..", "test", "fixtures", "codex", "rollout-1.jsonl");
const LINES = readFileSync(FIXTURE, "utf8").split("\n").filter(Boolean);
const FIXTURE_ID = "00000000-0000-4000-8000-000000000001";
const rt = codexRuntime();
const cmd = rt.cmd;

const PLAN: LaunchPlan = {
  name: "dev-1", job: "j", boss: "root", url: "http://x", tokenFile: "/t", mod: "/m", soulFile: "/s", model: "gpt-6-luna", effort: "high", permissionMode: "",
  settings: "", leanFile: "", leanChrome: "", channel: "", channelFlag: "", extraArgs: [], compactWindow: "300k", configDir: "/agents/dev-1/codex", project: "/p", firstPrompt: "hi", session: "s", lang: "en_US.UTF-8",
};

test("registry: codex is a kind with its caps and folder names", () => {
  expect(CODEX_KIND).toBe("codex");
  expect(runtimes().map((r) => r.kind)).toContain("codex");
  expect(resolveRuntime({ provider: "codex" }).kind).toBe("codex");
  expect(rt.dirs).toEqual({ agent: "codex", home: "codex-config" });
  expect(rt.caps).toMatchObject({ resume: true, interrupt: true, screen: true, permissions: true, mcp: true, ownDir: true, transcript: true, accountWindows: true, process: true, sleep: true, channels: true, plugin: false });
});

test("cmd: bin with the override, program words, auth status", () => {
  expect(cmd.bin({})).toBe("codex");
  expect(cmd.bin({ AGENTNET_CODEX_BIN: "/x/fake-codex" })).toBe("/x/fake-codex");
  expect(cmd.argvHead(["codex", "-m", "x"])).toBe(1);
  expect(cmd.authStatus).toBe("codex login status");
  expect(() => cmd.directorCommand("/d", { repo: "/r", port: 1, host: "h", home: "/h", rootToken: "/t", mod: "/m", settings: "/s" })).toThrow(/unsupported/i);
});

test("cmd: keptArgs drops the resume subcommand and the positional prompt, keeps flags with values", () => {
  expect(cmd.keptArgs(["-m", "gpt-6-luna", "-c", "model_reasoning_effort=high", "--no-alt-screen", "-C", "/w", "do the thing"])).toEqual(["-m", "gpt-6-luna", "-c", "model_reasoning_effort=high", "--no-alt-screen", "-C", "/w"]);
  expect(cmd.keptArgs(["resume", "abc-123", "-m", "m1", "--no-alt-screen", "old prompt"])).toEqual(["-m", "m1", "--no-alt-screen"]);
});

test("cmd: freshArgv puts the prompt last, after the kept flags", () => {
  expect(cmd.freshArgv(["codex", "resume", "old", "-m", "m1", "old prompt"], "new prompt")).toEqual(["codex", "-m", "m1", "new prompt"]);
});

test("cmd: resumeArgv is `codex resume <id> --no-alt-screen \"<prompt>\"` with model and effort set", () => {
  expect(cmd.resumeArgv(["codex", "--no-alt-screen"], "sess-1", null, "go")).toEqual(["codex", "resume", "sess-1", "--no-alt-screen", "go"]);
  expect(cmd.resumeArgv(["codex", "-m", "old", "--no-alt-screen"], "sess-1", "gpt-6-terra", "go", "low"))
    .toEqual(["codex", "resume", "sess-1", "-m", "gpt-6-terra", "--no-alt-screen", "-c", "model_reasoning_effort=low", "go"]);
  // an effort already set is replaced, not doubled
  expect(cmd.resumeArgv(["codex", "-c", "model_reasoning_effort=high", "--no-alt-screen"], "s", null, "go", "medium"))
    .toEqual(["codex", "resume", "s", "-c", "model_reasoning_effort=medium", "--no-alt-screen", "go"]);
  // no conversation: a fresh start with the same flags
  expect(cmd.resumeArgv(["codex", "--no-alt-screen"], null, "m2", "go")).toEqual(["codex", "--no-alt-screen", "-m", "m2", "go"]);
});

test("cmd: round trip fresh -> resume -> fresh keeps the flags", () => {
  const first = rt.launch(PLAN).argv;
  const resumed = cmd.resumeArgv(first, "sess-9", null, "again");
  expect(resumed.slice(0, 3)).toEqual(["codex", "resume", "sess-9"]);
  expect(resumed.at(-1)).toBe("again");
  expect(cmd.freshArgv(resumed, "p3")).toEqual(["codex", ...cmd.keptArgs(first.slice(1)), "p3"]);
});

test("cmd: setFlag replaces a value or inserts it after the program", () => {
  expect(cmd.setFlag(["codex", "-m", "a"], "-m", "b")).toEqual(["codex", "-m", "b"]);
  expect(cmd.setFlag(["codex", "--no-alt-screen"], "-m", "b")).toEqual(["codex", "-m", "b", "--no-alt-screen"]);
  expect(cmd.setFlag(["codex"], "-m")).toEqual(["codex"]);
});

test("launch: argv, CODEX_HOME in the env, first prompt last", () => {
  const out = rt.launch(PLAN);
  expect(out.argv).toEqual(["codex", "-m", "gpt-6-luna", "-c", "model_reasoning_effort=high", "--no-alt-screen", "hi"]);
  expect(out.env).toMatchObject({ CODEX_HOME: "/agents/dev-1/codex", AGENTNET_AGENT: "dev-1", AGENTNET_TOKEN_FILE: "/t", AGENTNET_URL: "http://x", AGENTNET_MOD: "/m", LANG: "en_US.UTF-8" });
  expect(out.files).toEqual([]);
  expect(rt.launch({ ...PLAN, model: "", effort: "", configDir: "", firstPrompt: "" }).argv).toEqual(["codex", "--no-alt-screen"]);
  expect("CODEX_HOME" in rt.launch({ ...PLAN, configDir: "" }).env).toBe(false);
});

// ---------- the parser, on the real fixture ----------
const parsed = LINES.map((l) => parseRolloutLine(l));

test("parser: history items by kind, from the fixture", () => {
  const items = parsed.flatMap((p) => (p?.history ? [p.history] : []));
  const count = (k: string) => items.filter((i) => i.kind === k).length;
  expect(count("owner")).toBe(3);
  expect(count("assistant")).toBe(4);
  expect(count("step")).toBe(6); // 3 calls and 3 outputs share ids pairwise
  expect(new Set(items.filter((i) => i.kind === "step").map((i) => i.id)).size).toBe(3);
  expect(count("event")).toBe(1);
  const owner = items.find((i) => i.kind === "owner") as { text?: string };
  expect(owner.text).toBe("Run the shell command: touch /tmp/spk-probe.txt . Then say ok.");
  const call = items.find((i) => i.kind === "step") as { tool?: string; status?: string };
  expect(call.tool).toBe("exec_command");
  expect(call).toMatchObject({ title: "touch /tmp/spk-probe.txt" });
  expect(call.status).toBe("running");
  const ev = items.find((i) => i.kind === "event") as { text?: string };
  expect(ev.text).toBe("Interrupted");
  for (const i of items) expect(typeof i.ts).toBe("number");
});

test("parser: model comes from turn_context", () => {
  expect(parsed.map((p) => p?.model).filter(Boolean)).toEqual(["gpt-6-luna"]);
});

test("parser: Tok of the fixture adds up to the hand-checked sum", () => {
  // last_token_usage of the 5 token_count lines: input 11648+11730+11768+11945+11969 = 59060, cached 8960+11645+11727+11765+11942 = 56039,
  // output 55+5+150+5+76 = 291 (reasoning 32 is inside output). input is a superset of cached: priced input = 59060 - 56039 = 3021.
  const sum = parsed.reduce<Tok>((a, p) => (p?.tok ? (a.map((v, i) => v + p.tok![i]!) as Tok) : a), [0, 0, 0, 0, 0, 0]);
  expect(sum).toEqual([3021, 291, 56039, 0, 0, 5]);
});

test("parser: one window of 43200 minutes (secondary null)", () => {
  const w = parsed.flatMap((p) => p?.window ?? []);
  expect(w.length).toBe(5);
  expect(w[0]).toEqual({ key: "primary", pct: 0, resetsAt: 1799876803, hours: 720 });
  expect(parsed.filter((p) => p?.window).every((p) => p!.window!.length === 1)).toBe(true);
});

test("parser: no session_meta id or account field reaches any output", () => {
  const out = JSON.stringify(parsed);
  expect(out).not.toContain(FIXTURE_ID);
  expect(out).not.toMatch(/creator_|account_scoped|user-[A-Za-z0-9]{10,}/);
  expect(parseRolloutLine(LINES[0]!)).toBeNull();
});

test("parser: junk, a truncated last line and unknown types give null", () => {
  expect(parseRolloutLine("")).toBeNull();
  expect(parseRolloutLine("{not json")).toBeNull();
  expect(parseRolloutLine(LINES[3]!.slice(0, 40))).toBeNull();
  expect(parseRolloutLine(JSON.stringify({ type: "world_state", payload: {} }))).toBeNull();
});

test("tokens and usage: Codex keys map to the one shape; reasoning is billed as output only when it is not inside it", () => {
  const raw = { input_tokens: 1000, cached_input_tokens: 400, cache_write_input_tokens: 100, output_tokens: 50, reasoning_output_tokens: 20, total_tokens: 1050 };
  expect(rt.tokens(raw)).toEqual([500, 50, 400, 100, 0, 1]);
  expect(rt.tokens({ ...raw, last_usage_includes_reasoning: false })).toEqual([500, 70, 400, 100, 0, 1]);
  expect(rt.usage(raw)).toEqual({ input: 500, output: 50, cacheRead: 400, cacheWrite: 100, turns: 1 });
  expect(rt.tokens({})).toEqual([0, 0, 0, 0, 0, 1]);
});

/** A Codex home holding a copy of a real models_cache.json (fetched 2026-12-14), or none. AGENTNET_CODEX_HOME points there for the run. */
function withHome<T>(cache: boolean, f: () => T): T {
  const home = mkdtempSync(join(tmpdir(), "an-cxm-")), old = [process.env.AGENTNET_CODEX_HOME, process.env.AGENTNET_CODEX_ACCOUNT_HOME];
  if (cache) copyFileSync(join(import.meta.dir, "..", "..", "test", "fixtures", "codex", "models_cache.json"), join(home, "models_cache.json"));
  process.env.AGENTNET_CODEX_HOME = home; process.env.AGENTNET_CODEX_ACCOUNT_HOME = home;
  try { return f(); } finally { for (const [k, v] of [["AGENTNET_CODEX_HOME", old[0]], ["AGENTNET_CODEX_ACCOUNT_HOME", old[1]]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } rmSync(home, { recursive: true, force: true }); }
}

test("models: with a cache the listed ids are the CLI's own visible ones, priced by match", () => withHome(true, () => {
  const m = rt.models(), listed = m.filter((r) => r.id);
  expect(m.every((r) => r.vendor === "openai")).toBe(true);
  expect(listed.map((r) => r.id)).toEqual(["gpt-6-luna", "gpt-5.6-luna"]); // not hidden, not invented
  expect(listed[0]).toMatchObject({ label: "GPT-6-Luna", family: "luna", in: 0.1, out: 0.5, cacheRead: 0.01 });
  expect(m.find((r) => "gpt-5.6-terra".includes(r.match))).toMatchObject({ in: 2, out: 12 }); // hidden: priced, not listed
  expect(m.find((r) => "gpt-5.6-terra".includes(r.match))!.id).toBeUndefined();
  expect(rt.defaultModel!()).toBe("gpt-6-luna");
}));

test("models: no cache falls back to the ids of the real cache, and a hidden or unpriced id has no price", () => withHome(false, () => {
  expect(rt.models().filter((r) => r.id).map((r) => r.id)).toEqual(["gpt-6-luna", "gpt-5.6-luna"]);
  expect(rt.defaultModel!()).toBe("gpt-6-luna");
  const reserve = rt.models().find((r) => "gpt-reserve".includes(r.match))!;
  expect(reserve.in).toBeUndefined(); expect(reserve.id).toBeUndefined();
}));

test("models: an id the cache lists and no price row matches is listed with no price", () => withHome(false, () => {
  writeFileSync(join(process.env.AGENTNET_CODEX_HOME!, "models_cache.json"), JSON.stringify({ models: [{ slug: "gpt-9-new", display_name: "GPT-9", visibility: "list", priority: 1 }] }));
  const row = rt.models()[0]!;
  expect(row).toMatchObject({ id: "gpt-9-new", label: "GPT-9", match: "gpt-9-new" }); expect(row.in).toBeUndefined();
}));

// ---------- files: history, transcript path, account ----------
function scratch() {
  const home = mkdtempSync(join(tmpdir(), "codex-test-")), old = process.env.AGENTNET_CODEX_HOME;
  process.env.AGENTNET_CODEX_HOME = home;
  const day = join(home, "sessions", "2026", "12", "14"); mkdirSync(day, { recursive: true });
  const file = join(day, `rollout-2026-12-14T22-46-32-${FIXTURE_ID}.jsonl`); copyFileSync(FIXTURE, file);
  return { home, file, restore() { if (old === undefined) delete process.env.AGENTNET_CODEX_HOME; else process.env.AGENTNET_CODEX_HOME = old; rmSync(home, { recursive: true, force: true }); } };
}
const H: Handle = { agent: "", session: "", pid: null, conversation: FIXTURE_ID, project: "/work/demo" };

test("transcriptPath finds the rollout by the id in its name, never another file", () => {
  const s = scratch();
  try {
    expect(rt.transcriptPath(H)).toBe(s.file);
    expect(rt.transcriptPath({ ...H, conversation: "nope" })).toBeNull();
    expect(rt.transcriptPath({ ...H, conversation: null })).toBeNull();
    expect(rt.cmd.hasConversation({ CODEX_HOME: s.home }, "/x", FIXTURE_ID)).toBe(true);
    expect(rt.cmd.hasConversation({ CODEX_HOME: s.home }, "/x", "other")).toBe(false);
    expect(rt.transcriptFiles(s.home)).toEqual([s.file]);
    expect(rt.transcriptFile(join(s.home, "sessions", "2026", "12", "14"), FIXTURE_ID)).toBe(s.file);
  } finally { s.restore(); }
});

test("history: oldest first, a tool output closes its step, max keeps the newest", async () => {
  const s = scratch();
  try {
    const items = await rt.history(H);
    expect(items.map((i) => i.kind)).toEqual(["owner", "step", "assistant", "owner", "assistant", "step", "assistant", "owner", "assistant", "step", "event"]);
    expect((items[1] as { status?: string }).status).toBe("done");
    expect((await rt.history(H, { max: 2 })).map((i) => i.kind)).toEqual(["step", "event"]);
    expect(await rt.history({ ...H, conversation: "none-yet" })).toEqual([]);
    expect(JSON.stringify(items)).not.toContain(FIXTURE_ID);
  } finally { s.restore(); }
});

test("account: the newest rate_limits, one window of 720 hours, plan from plan_type; stale after its reset", () => {
  const s = scratch();
  try {
    const a = rt.account!(1799876000);
    expect(a.windows).toEqual([{ key: "primary", pct: 0, resetsAt: 1799876804, hours: 720 }]);
    expect(a.plan).toBe("free");
    expect(a.reason).toBeNull();
    expect(a.source).toBe("rollout");
    const late = rt.account!(1799876804 + 5);
    expect(late.windows).toEqual([]);
    expect(late.reason).toMatch(/reset/i);
  } finally { s.restore(); }
});

test("account: no rollout gives no window and says why", () => {
  const home = mkdtempSync(join(tmpdir(), "codex-test-")), old = process.env.AGENTNET_CODEX_HOME;
  process.env.AGENTNET_CODEX_HOME = home;
  try { const a = rt.account!(1); expect(a.windows).toEqual([]); expect(a.reason).toBeTruthy(); writeFileSync(join(home, "x"), ""); }
  finally { if (old === undefined) delete process.env.AGENTNET_CODEX_HOME; else process.env.AGENTNET_CODEX_HOME = old; rmSync(home, { recursive: true, force: true }); }
});

test("account: the rate_limits of an agent's own home count; every agent home is read, not only the machine home", () => {
  const root = mkdtempSync(join(tmpdir(), "codex-root-")), old = [process.env.AGENTNET_CODEX_HOME, process.env.AGENTNET_CODEX_ACCOUNT_HOME];
  delete process.env.AGENTNET_CODEX_HOME; process.env.AGENTNET_CODEX_ACCOUNT_HOME = join(root, "accounts", "codex-main");
  try {
    const own = providerDir("probe-1", CODEX_KIND, { root }), day = join(own, "sessions", "2026", "12", "15"); mkdirSync(day, { recursive: true });
    copyFileSync(FIXTURE, join(day, `rollout-2026-12-15T07-41-00-${FIXTURE_ID}.jsonl`));
    const homes = allCodexHomes(root);
    expect(homes).toContain(own);
    expect(newestLimits(homes)?.windows).toEqual([{ key: "primary", pct: 0, resetsAt: 1799876804, hours: 720 }]); // live run: windows [] while the probe's own home had 11 rate_limits lines
    expect(newestLimits([join(root, "accounts", "codex-main")])).toBeNull();
  } finally { for (const [k, v] of [["AGENTNET_CODEX_HOME", old[0]], ["AGENTNET_CODEX_ACCOUNT_HOME", old[1]]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } rmSync(root, { recursive: true, force: true }); }
});

test("models: size comes from the family, an unknown id has none (AGENT-1292)", () => withHome(false, () => {
  const slugs = ["gpt-6.3-astra", "gpt-6.1-sol", "gpt-6.1-terra", "gpt-9-new"];
  writeFileSync(join(process.env.AGENTNET_CODEX_HOME!, "models_cache.json"), JSON.stringify({ models: slugs.map((slug, i) => ({ slug, display_name: slug, visibility: "list", priority: i })) }));
  const m = rt.models();
  expect(slugs.map((s) => m.find((r) => r.id === s)!.size)).toEqual(["big", "big", "medium", undefined]);
  expect(m.find((r) => r.id === "gpt-6.1-terra")!.in).toBeUndefined(); // a size-only row adds no price
}));

test("history keeps all calls of a completed wrapper and merges its single output once", async () => {
  const s = scratch();
  try {
    const call = readFileSync(join(import.meta.dir, "codex-exec.jsonl"), "utf8");
    writeFileSync(s.file, call + JSON.stringify({ type: "response_item", payload: { type: "custom_tool_call_output", call_id: "batch", output: "result" } }));
    const items = await rt.history(H);
    expect(items).toHaveLength(4);
    expect(items.every(i => "status" in i && i.status === "done")).toBe(true);
    expect(items.filter(i => "out" in i)).toHaveLength(1);
  } finally { s.restore(); }
});
