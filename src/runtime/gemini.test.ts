// The Gemini adapter (G1+G4): command line round trips, the launch record, the chat-file parser on a real (scrubbed) fixture,
// history, tokens, and the daily request counter. No real gemini, no paid call: the fixture is a trimmed copy of a real chat file.
import { expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { allHomes, DEFAULT_DAILY_REQUESTS, GEMINI_KIND, geminiRuntime } from "./gemini";
import { parseGeminiLine, readSession } from "./geminiTranscript";
import { resolveRuntime, runtimes } from "./index";
import type { Handle, LaunchPlan, Tok } from "./types";

const FIXTURE = join(import.meta.dir, "..", "..", "test", "fixtures", "gemini", "session-1.jsonl");
const TEXT = readFileSync(FIXTURE, "utf8");
const LINES = TEXT.split("\n").filter(Boolean);
const FIXTURE_ID = "00000000-0000-4000-8000-000000000003";
const rt = geminiRuntime();
const cmd = rt.cmd;

const PLAN: LaunchPlan = {
  name: "dev-1", job: "j", boss: "root", url: "http://x", tokenFile: "/t", mod: "/m", soulFile: "/s", model: "flash-lite", effort: "high", permissionMode: "",
  settings: "", leanFile: "", leanChrome: "", channel: "", channelFlag: "", extraArgs: [], compactWindow: "300k", configDir: "/agents/dev-1/gemini", project: "/p", firstPrompt: "hi", session: "s", lang: "en_US.UTF-8",
};

test("registry: gemini is a kind with its caps and folder names; no window", () => {
  expect(GEMINI_KIND).toBe("gemini");
  expect(runtimes().map((r) => r.kind)).toContain("gemini");
  expect(resolveRuntime({ provider: "gemini" }).kind).toBe("gemini");
  expect(rt.dirs).toEqual({ agent: "gemini", home: "gemini-config" });
  expect(rt.caps).toMatchObject({ resume: true, interrupt: true, screen: true, permissions: true, mcp: true, ownDir: true, transcript: true, process: true, sleep: true, plugin: false, channels: false, accountWindows: false });
  expect(rt.account).toBeUndefined();
});

test("cmd: bin with the override, program words, auth status", () => {
  expect(cmd.bin({})).toBe("gemini");
  expect(cmd.bin({ AGENTNET_GEMINI_BIN: "/x/fake-gemini" })).toBe("/x/fake-gemini");
  expect(cmd.argvHead(["gemini", "-m", "x"])).toBe(1);
  expect(cmd.authStatus).toBe("gemini-auth-status");
  expect(cmd.passEnv).toContain("GEMINI_CLI_HOME");
  expect(() => cmd.directorCommand("/d", { repo: "/r", port: 1, host: "h", home: "/h", rootToken: "/t", mod: "/m", settings: "/s" })).toThrow(/unsupported/i);
});

test("cmd: keptArgs drops resume, session id, prompt flags and the positional prompt; keeps the rest", () => {
  expect(cmd.keptArgs(["-m", "flash-lite", "--skip-trust", "--approval-mode", "default", "-i", "do it", "--session-id", "abc"])).toEqual(["-m", "flash-lite", "--skip-trust", "--approval-mode", "default"]);
  expect(cmd.keptArgs(["--resume", "abc-123", "-m", "m1", "--include-directories", "/w", "-e", "ext", "-s", "old prompt"])).toEqual(["-m", "m1", "--include-directories", "/w", "-e", "ext", "-s"]);
  expect(cmd.keptArgs(["-r", "latest", "-p", "x", "--skip-trust"])).toEqual(["--skip-trust"]);
});

test("cmd: freshArgv puts the prompt last as -i, after the kept flags", () => {
  expect(cmd.freshArgv(["gemini", "--resume", "old", "-m", "m1", "-i", "old prompt"], "new prompt")).toEqual(["gemini", "-m", "m1", "-i", "new prompt"]);
  expect(cmd.freshArgv(["gemini", "-m", "m1"], "")).toEqual(["gemini", "-m", "m1"]);
});

test("cmd: resumeArgv is `gemini --resume <id> <flags> -i \"<prompt>\"` with the model set; effort has no flag", () => {
  expect(cmd.resumeArgv(["gemini", "--skip-trust"], "sess-1", null, "go")).toEqual(["gemini", "--resume", "sess-1", "--skip-trust", "-i", "go"]);
  expect(cmd.resumeArgv(["gemini", "-m", "old", "--skip-trust"], "sess-1", "pro", "go", "low")).toEqual(["gemini", "--resume", "sess-1", "-m", "pro", "--skip-trust", "-i", "go"]);
  expect(cmd.resumeArgv(["gemini", "--skip-trust"], null, "flash", "go")).toEqual(["gemini", "--skip-trust", "-m", "flash", "-i", "go"]);
});

test("cmd: round trip fresh -> resume -> fresh keeps the flags", () => {
  const first = rt.launch(PLAN).argv;
  const resumed = cmd.resumeArgv(first, "sess-9", null, "again");
  expect(resumed.slice(0, 3)).toEqual(["gemini", "--resume", "sess-9"]);
  expect(resumed.slice(-2)).toEqual(["-i", "again"]);
  expect(cmd.freshArgv(resumed, "p3")).toEqual(["gemini", ...cmd.keptArgs(first.slice(1)), "-i", "p3"]);
});

test("cmd: setFlag replaces a value or inserts it after the program", () => {
  expect(cmd.setFlag(["gemini", "-m", "a"], "-m", "b")).toEqual(["gemini", "-m", "b"]);
  expect(cmd.setFlag(["gemini", "--skip-trust"], "-m", "b")).toEqual(["gemini", "-m", "b", "--skip-trust"]);
  expect(cmd.setFlag(["gemini"], "-m")).toEqual(["gemini"]);
});

test("cmd: startScript quotes values and drops the terminal's own variables", () => {
  const s = cmd.startScript(["gemini", "-i", "it's"], { GEMINI_CLI_HOME: "/h", TMUX: "x", NOT_VALID: "1", "BAD-NAME": "2" });
  expect(s).toContain("export GEMINI_CLI_HOME='/h'");
  expect(s).not.toContain("TMUX");
  expect(s).not.toContain("BAD-NAME");
  expect(s).toContain(`exec 'gemini' '-i' 'it'\\''s'`);
});

test("launch: argv, GEMINI_CLI_HOME in the env, first prompt last as -i", () => {
  const out = rt.launch(PLAN);
  expect(out.argv).toEqual(["gemini", "-m", "flash-lite", "--skip-trust", "-i", "hi"]);
  expect(out.env).toMatchObject({ GEMINI_CLI_HOME: "/agents/dev-1/gemini", AGENTNET_AGENT: "dev-1", AGENTNET_TOKEN_FILE: "/t", AGENTNET_URL: "http://x", AGENTNET_MOD: "/m", LANG: "en_US.UTF-8" });
  expect(out.files).toEqual([]);
  expect(rt.launch({ ...PLAN, model: "", configDir: "", firstPrompt: "" }).argv).toEqual(["gemini", "--skip-trust"]);
  expect("GEMINI_CLI_HOME" in rt.launch({ ...PLAN, configDir: "" }).env).toBe(false);
});

test("answer: a permission has no dialog to answer (the BeforeTool hook asks)", async () => {
  expect(await rt.answer!("x")).toMatchObject({ ok: false });
});

// ---------- the parser, on the real fixture ----------
const parsed = LINES.map((l) => parseGeminiLine(l));

test("parser: history of the fixture by kind; a rewritten record closes its step by id", () => {
  const items = readSession(TEXT).kept.flatMap((r) => [...(r.p.history ? [r.p.history] : []), ...(r.p.more ?? [])]);
  expect(items.map((i) => i.kind)).toEqual(["owner", "step", "assistant", "event", "event", "owner", "assistant", "owner", "assistant"]);
  const owner = items[0] as { text?: string };
  expect(owner.text).toBe("Run the shell command: echo hello. Then in one line tell me the ticket number and the branch name that were mentioned to you, and stop.");
  const step = items[1] as { tool?: string; status?: string; out?: string; inp?: string };
  expect(step).toMatchObject({ tool: "run_shell_command", status: "done" });
  expect(step.out).toContain("hello");
  expect(step.inp).toContain("echo hello");
  expect((items[2] as { text?: string }).text).toBe("Ticket number: TK-4417, Branch name: BR-8802.");
  // the injected hook context is not the owner's text
  expect((items[7] as { text?: string }).text).toBe("agentnet: new message");
  for (const i of items) expect(typeof i.ts).toBe("number");
});

test("parser: the first user record (session context) and control lines give nothing", () => {
  expect(parsed[0]).toBeNull(); // header
  expect(parsed[1]).toBeNull(); // <session_context>
  expect(parsed[2]).toBeNull(); // {"$set":...}
});

test("parser: model is read from each gemini record", () => {
  expect(parsed.map((p) => p?.model).filter(Boolean)).toEqual(Array(6).fill("gemini-3.5-flash-lite")); // 3 writes of one record + 3 more
});

test("parser: Tok of the fixture adds up to the hand-checked sum (each record once)", () => {
  // 4 gemini records (one is written 3 times). input 11198+11872+11931+11996 = 46997, cached 0+0+8109+8104 = 16213 (a subset of input),
  // output 28+20+12+12 = 72, thoughts 576+321+226+303 = 1426 (billed as output): priced input 46997-16213 = 30784, output 72+1426 = 1498.
  // Check: total of the records = input + output + thoughts = 48495.
  const sum = readSession(TEXT).all.reduce<Tok>((a, r) => (r.p.tok ? (a.map((v, i) => v + r.p.tok![i]!) as Tok) : a), [0, 0, 0, 0, 0, 0]);
  expect(sum).toEqual([30784, 1498, 16213, 0, 0, 4]);
  expect(30784 + 16213 + 1498).toBe(48495);
  // a line alone is pure: the rewritten record gives the same Tok three times, and carries its key so a tailer counts it once
  const same = parsed.filter((p) => p?.key === parsed[5]!.key);
  expect(same.length).toBe(3);
  expect(new Set(same.map((p) => p!.tok!.join())).size).toBe(1);
});

test("parser: request count is one per gemini record id", () => {
  const s = readSession(TEXT);
  expect(s.all.filter((r) => r.p.request).length).toBe(4);
});

test("parser: no session id, project hash or path reaches any output", () => {
  const out = JSON.stringify(readSession(TEXT).kept) + JSON.stringify(parsed);
  expect(out).not.toContain(FIXTURE_ID);
  expect(out).not.toMatch(/\/Users\/|projectHash|0{32}/);
  expect(TEXT).not.toMatch(/\/Users\/|yavuz|@[a-z]+\./i);
});

test("parser: junk, a truncated last line and unknown types give null", () => {
  expect(parseGeminiLine("")).toBeNull();
  expect(parseGeminiLine("{not json")).toBeNull();
  expect(parseGeminiLine(LINES[5]!.slice(0, 40))).toBeNull();
  expect(parseGeminiLine(JSON.stringify({ id: "x", type: "mystery", content: "a" }))).toBeNull();
  // a truncated last line inside a file is skipped, the rest is read
  expect(readSession(TEXT + LINES[11]!.slice(0, 60)).all.length).toBe(readSession(TEXT).all.length);
});

test("parser: $rewindTo removes that message and every later one from the history; tokens and requests stay", () => {
  const idOf = (n: number) => JSON.parse(LINES[n]!).id as string;
  const rewound = `${TEXT}${JSON.stringify({ $rewindTo: idOf(11) })}\n`; // the first text answer and everything after it
  const s = readSession(rewound);
  const kinds = s.kept.flatMap((r) => (r.p.history ? [r.p.history.kind] : []));
  expect(kinds).toEqual(["owner", "step"]);
  expect(s.all.filter((r) => r.p.request).length).toBe(4);
});

test("tokens and usage: Gemini keys map to the one shape; input holds the cached part; thoughts are output", () => {
  const raw = { input: 1000, output: 50, cached: 400, thoughts: 20, tool: 30, total: 1100 };
  expect(rt.tokens(raw)).toEqual([630, 70, 400, 0, 0, 1]);
  expect(rt.usage(raw)).toEqual({ input: 630, output: 70, cacheRead: 400, cacheWrite: 0, turns: 1, requests: 1 });
  expect(rt.tokens({})).toEqual([0, 0, 0, 0, 0, 1]);
});

test("models: google rows, family by tier, flash-lite before flash, unpublished price is absent", () => {
  const m = rt.models();
  expect(m.every((r) => r.vendor === "google")).toBe(true);
  const pick = (id: string) => m.find((r) => id.includes(r.match))!;
  expect(pick("gemini-3.5-flash-lite")).toMatchObject({ family: "flash-lite", in: 0.3, out: 2.5 });
  expect(pick("gemini-3-flash-preview")).toMatchObject({ family: "flash", in: 0.5, out: 3 });
  expect(pick("gemini-3.1-pro-preview")).toMatchObject({ family: "pro", in: 2, out: 12 });
  expect(pick("gemini-3.5-flash")).toMatchObject({ family: "flash" }); expect(pick("gemini-3.5-flash").in).toBeUndefined();
  expect(m.filter((r) => r.id).map((r) => r.id)).not.toContain("gemini-3.5-flash-lite-x");
  expect(rt.defaultModel!()).toBe("gemini-3-flash-preview");
  expect(m.some((r) => r.id === rt.defaultModel!())).toBe(true);
});

// ---------- files: history, transcript path, request counter ----------
function scratch() {
  const home = mkdtempSync(join(tmpdir(), "gemini-test-")), old = process.env.AGENTNET_GEMINI_HOME;
  process.env.AGENTNET_GEMINI_HOME = home;
  const dir = join(home, ".gemini", "tmp", "demo", "chats"); mkdirSync(dir, { recursive: true });
  const file = join(dir, "session-2026-12-14T22-29-00000000.jsonl"); copyFileSync(FIXTURE, file);
  return { home, file, dir, restore() { if (old === undefined) delete process.env.AGENTNET_GEMINI_HOME; else process.env.AGENTNET_GEMINI_HOME = old; rmSync(home, { recursive: true, force: true }); } };
}
const H: Handle = { agent: "", session: "", pid: null, conversation: FIXTURE_ID, project: "/work/demo" };

test("transcriptPath finds the chat file by the id in its header and name, never another file", () => {
  const s = scratch();
  try {
    writeFileSync(join(s.dir, "session-2026-12-14T23-00-00000000.jsonl"), '{"sessionId":"00000000-0000-4000-8000-0000000000ff","kind":"main"}\n'); // same id8, other session
    expect(rt.transcriptPath(H)).toBe(s.file);
    expect(rt.transcriptPath({ ...H, conversation: "nope" })).toBeNull();
    expect(rt.transcriptPath({ ...H, conversation: null })).toBeNull();
    expect(rt.cmd.hasConversation({ GEMINI_CLI_HOME: s.home }, "/x", FIXTURE_ID)).toBe(true);
    expect(rt.cmd.hasConversation({ GEMINI_CLI_HOME: s.home }, "/x", "other")).toBe(false);
    expect(rt.transcriptFiles(s.home)).toContain(s.file);
    expect(rt.transcriptFile(join(s.home, ".gemini", "tmp"), FIXTURE_ID)).toBe(s.file);
  } finally { s.restore(); }
});

test("history: oldest first, a rewritten record closes its step, max keeps the newest", async () => {
  const s = scratch();
  try {
    const items = await rt.history(H);
    expect(items.map((i) => i.kind)).toEqual(["owner", "step", "assistant", "event", "event", "owner", "assistant", "owner", "assistant"]);
    expect((items[1] as { status?: string }).status).toBe("done");
    expect((await rt.history(H, { max: 2 })).map((i) => i.kind)).toEqual(["owner", "assistant"]);
    expect(await rt.history({ ...H, conversation: "none-yet" })).toEqual([]);
    expect(JSON.stringify(items)).not.toContain(FIXTURE_ID);
  } finally { s.restore(); }
});

test("history: a legacy .json chat file is read the same way", async () => {
  const s = scratch();
  try {
    rmSync(s.file);
    const messages = LINES.map((l) => JSON.parse(l)).filter((o) => o.type);
    writeFileSync(join(s.dir, "session-2026-12-14T22-29-00000000.json"), JSON.stringify({ sessionId: FIXTURE_ID, messages: messages.filter((m, i, a) => a.findLastIndex((x) => x.id === m.id) === i) }));
    expect((await rt.history(H)).map((i) => i.kind)).toEqual(["owner", "step", "assistant", "event", "event", "owner", "assistant", "owner", "assistant"]);
  } finally { s.restore(); }
});

test("requests: one per gemini record per day, from every chat file; the cap default is 200", () => {
  const s = scratch();
  try {
    expect(DEFAULT_DAILY_REQUESTS).toBe(200);
    const day = Date.UTC(2026, 11, 14, 12) / 1000;
    expect(rt.requestsToday!(day)).toEqual({ day: "2026-12-14", count: 4 });
    expect(rt.requestsToday!(day + 86400)).toEqual({ day: "2026-12-15", count: 0 });
    // a second chat file of the same day adds to the count
    copyFileSync(FIXTURE, join(s.dir, "session-2026-12-14T23-00-00000000.jsonl"));
    expect(rt.requestsToday!(day).count).toBe(8);
  } finally { s.restore(); }
});

test("requests: no chat folder gives zero", () => {
  const home = mkdtempSync(join(tmpdir(), "gemini-test-")), old = process.env.AGENTNET_GEMINI_HOME;
  process.env.AGENTNET_GEMINI_HOME = home;
  try { expect(rt.requestsToday!(1).count).toBe(0); }
  finally { if (old === undefined) delete process.env.AGENTNET_GEMINI_HOME; else process.env.AGENTNET_GEMINI_HOME = old; rmSync(home, { recursive: true, force: true }); }
});

test("argvHead: node options before the script stay in the head", () => {
  const cmd = geminiRuntime().cmd, argv = ["/opt/node", "--max-old-space-size=8192", "/x/.bin/gemini", "-m", "flash-lite", "--skip-trust", "-i", "boot"];
  const r = cmd.resumeArgv(argv, "8f35a75e-0a18", null, "");
  expect(r.slice(0, 3)).toEqual(argv.slice(0, 3));
  expect(r.indexOf("--resume")).toBe(3);
});

test("requests: every agent's own Gemini home counts (live run: the counter read only the owner's home and showed 0)", () => {
  const root = mkdtempSync(join(tmpdir(), "gemini-homes-")), old = process.env.AGENTNET_GEMINI_HOME;
  delete process.env.AGENTNET_GEMINI_HOME;
  try {
    mkdirSync(join(root, "agents", "g-1", "gemini"), { recursive: true }); mkdirSync(join(root, "agents", "c-1", "claude"), { recursive: true });
    const homes = allHomes(root);
    expect(homes).toContain(join(root, "agents", "g-1", "gemini"));
    expect(homes.some((h) => h.includes("c-1"))).toBe(false);
  } finally { if (old !== undefined) process.env.AGENTNET_GEMINI_HOME = old; rmSync(root, { recursive: true, force: true }); }
});
