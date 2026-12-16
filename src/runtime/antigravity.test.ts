// The Antigravity adapter: argv, the fake-CLI round trip, the parsers (fixtures recorded from a signed-in agy 1.5.31) and the config files. `agy` is never run: a fake script stands in.
import { expect, test } from "bun:test";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, renameSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { antigravityConnect, antigravityRuntime, freshArgv, keptArgs, launch, MODE_FLAGS, prepareConfig, recordFiles, resumeArgv, transcriptOf } from "./antigravity";
import { HOOK_NAME, linkLogin, markAccount, onboardingFile, settingsFile, writeConfig } from "./antigravityConfig";
import { parseAntigravityLine, readRecords, streamEvent } from "./antigravityTranscript";
import { envelopeOf, limitsOf, usageOf } from "./antigravityUsage";
import type { LaunchPlan } from "./types";

const FIX = join(import.meta.dir, "..", "..", "test", "fixtures", "antigravity");
const fixture = (n: string) => readFileSync(join(FIX, n), "utf8");
const plan = (o: Partial<LaunchPlan> = {}): LaunchPlan => ({ name: "a1", job: "j", boss: "root", url: "http://x", tokenFile: "/t", mod: "/m", soulFile: "", model: "", effort: "", permissionMode: "", settings: "", leanFile: "", leanChrome: "", channel: "", channelFlag: "", extraArgs: [], compactWindow: "", configDir: "", project: "/p", firstPrompt: "do it", session: "s", lang: "en_US.UTF-8", ...o });

test("the runtime is registered with probe-settled caps", async () => {
  const rt = antigravityRuntime();
  expect(rt.kind).toBe("antigravity");
  expect(rt.dirs).toEqual({ agent: "antigravity", home: "antigravity-config" });
  expect(rt.caps).toMatchObject({ transcript: true, accountWindows: true, permissions: true, resume: true });
  expect(rt.liveSettings).toEqual({ mode: true, model: true, effort: true });
  expect(rt.liveWire?.({ mode: "plan", model: "gemini-4-hydrogen-low", effort: "low" })).toEqual({ ok: true, wire: { mode: "plan", model: "gemini-4-hydrogen-low", effort: "low" } });
  expect(rt.mark?.paths[0]?.d.length).toBeGreaterThan(50);
  const { runtimes, connectProviders } = await import("./index");
  expect(runtimes().map((r) => r.kind)).toContain("antigravity");
  expect(connectProviders().filter((c) => c.kind === "antigravity").length).toBe(1);
});

test("start argv: model, effort, mode flags, interactive prompt last; the env turns the auto update off", () => {
  const out = launch(plan({ model: "m1", effort: "high", permissionMode: "plan", configDir: "/h" }));
  expect(out.argv).toEqual(["agy", "--model", "m1", "--effort", "high", "--gemini_dir=/h/.gemini", "--mode", "plan", "-i", "do it"]);
  expect(out.env).toMatchObject({ AGY_CLI_DISABLE_AUTO_UPDATE: "true", AGENTNET_AGENT: "a1", HOME: "/h" });
  expect(launch(plan({ permissionMode: "bypassPermissions", firstPrompt: "" })).argv).toEqual(["agy", "--dangerously-skip-permissions"]);
});

test("approval: the permission mode of the spawn picks the flags from one table; the default mode never waits for a human key", () => {
  const argvOf = (permissionMode: string) => launch(plan({ permissionMode, firstPrompt: "" })).argv.slice(1);
  expect(MODE_FLAGS).toEqual({ "": ["--dangerously-skip-permissions"], default: ["--dangerously-skip-permissions"], bypassPermissions: ["--dangerously-skip-permissions"], plan: ["--mode", "plan"], acceptEdits: ["--mode", "accept-edits"], auto: ["--mode", "auto"] });
  for (const m of Object.keys(MODE_FLAGS)) expect(argvOf(m)).toEqual([...MODE_FLAGS[m]!]);
  expect(argvOf("some-new-mode")).toEqual(["--dangerously-skip-permissions"]); // an unknown mode is the default, never a prompt
  // the flags survive a resume
  expect(resumeArgv(["agy", ...argvOf("")], "c1", null, "hi")).toEqual(["agy", "--conversation", "c1", "--dangerously-skip-permissions", "-i", "hi"]);
});

test("the gemini dir flag is absolute and comes from the agent home; no home, no flag", () => {
  expect(launch(plan({ configDir: "/h" })).argv).toContain("--gemini_dir=/h/.gemini");
  expect(launch(plan({ configDir: "" })).argv.some((a) => a.startsWith("--gemini_dir"))).toBe(false);
  expect(keptArgs(["--gemini_dir=/h/.gemini", "-i", "x"])).toEqual(["--gemini_dir=/h/.gemini"]);
});

test("resume argv: --conversation first, old resume and prompt dropped, model and effort set", () => {
  const old = ["agy", "--model", "m0", "--conversation", "old-id", "-i", "first", "--mode", "auto"];
  expect(keptArgs(old.slice(1))).toEqual(["--model", "m0", "--mode", "auto"]);
  expect(resumeArgv(old, "abc", "m2", "next", "low")).toEqual(["agy", "--conversation", "abc", "--model", "m2", "--mode", "auto", "--effort", "low", "-i", "next"]);
  expect(resumeArgv(old, null, null, "")).toEqual(["agy", "--model", "m0", "--mode", "auto"]);
  expect(freshArgv(old, "again")).toEqual(["agy", "--model", "m0", "--mode", "auto", "-i", "again"]);
});

test("fake CLI: the argv of a resume reaches the program and its envelope parses", async () => {
  const out = mkdtempSync(join(tmpdir(), "an-agy-"));
  const argv = [join(FIX, "fake-agy"), ...resumeArgv(["agy"], "conv-1", "m1", "hi").slice(1)];
  const p = Bun.spawn(argv, { env: { ...process.env, ...launch(plan()).env, FAKE_AGY_OUT: out }, stdout: "pipe" });
  const env = envelopeOf(await new Response(p.stdout).text());
  await p.exited;
  expect(readFileSync(join(out, "argv"), "utf8").trim().split("\n")).toEqual(["--conversation", "conv-1", "--model", "m1", "-i", "hi"]);
  expect(readFileSync(join(out, "env"), "utf8").trim()).toBe("true");
  expect(env).toMatchObject({ conversation: "c0ffee00-1111-4222-8333-444455556666", response: "hello", turns: 2, seconds: 3.5 });
});

test("status parse: signed in names the method only; not signed in; anything else is unknown", () => {
  const parse = antigravityConnect.status.parse;
  expect(parse("Signed in as someone@example.test (Google OAuth).", 0, "", () => false)).toEqual({ connected: true, account: "Google login" });
  expect(JSON.stringify(parse("Signed in as someone@example.test (Google OAuth).", 0, "", () => false))).not.toContain("example.test");
  expect(parse("Error: not signed in; run 'antigravity login' to sign in", 1, "", () => false)).toEqual({ connected: false, account: null });
  expect(parse("", null, "", () => false)).toEqual({ connected: null, account: null });
  expect(antigravityConnect.status.argv!({ AGENTNET_ANTIGRAVITY_BIN: "/x/agy" })).toEqual(["/x/agy", "login", "--status"]);
  expect(antigravityConnect.paste!.localBrowser!.argv({})).toEqual(["agy", "login"]);
  expect(antigravityConnect.disconnect).toBe(false);
});

test("fake CLI: status exit codes and usage --json feed the parsers", async () => {
  const run = async (args: string[], signed: string) => { const p = Bun.spawn([join(FIX, "fake-agy"), ...args], { env: { ...process.env, FAKE_AGY_SIGNED: signed }, stdout: "pipe", stderr: "pipe" }); const out = await new Response(p.stdout).text(); return { out, exit: await p.exited }; };
  const yes = await run(["login", "--status"], "yes"), no = await run(["login", "--status"], "no");
  expect(antigravityConnect.status.parse(yes.out, yes.exit, "", () => false).connected).toBe(true);
  expect(antigravityConnect.status.parse(no.out, no.exit, "", () => false).connected).toBe(false);
  const u = limitsOf(JSON.parse((await run(["usage", "--json"], "yes")).out), 1)!;
  expect(u.windows).toEqual([{ key: "gemini-weekly", pct: 0, resetsAt: Date.parse("2026-12-22T09:24:09Z") / 1000, hours: 168 }]);
});

test("transcript parse: owner, answer, tool call, tokens and errors from a real record; control and system lines are skipped", () => {
  const lines = fixture("transcript.jsonl").split("\n");
  const recs = lines.map(parseAntigravityLine);
  expect(recs[0]).toMatchObject({ key: "s:0", history: { kind: "owner", text: "Reply with the word ok." } });
  expect(recs[1]).toMatchObject({ key: "s:1", model: "gemini-4-hydrogen-high", tok: [10906, 24, 0, 0, 0, 1], history: { kind: "assistant", text: "ok" } });
  expect(recs[3]).toBeNull(); // SYSTEM_MESSAGE
  expect(recs[4]!.history).toMatchObject({ kind: "event" });
  expect(recs[6]).toMatchObject({ tok: [11150, 107, 0, 0, 0, 1], history: { kind: "step", tool: "run_command", title: "List current folder" } });
  expect(recs[10]).toMatchObject({ tok: [2190, 20, 9101, 0, 0, 1], history: { text: "again" } });
  expect(parseAntigravityLine("{broken")).toBeNull();
  expect(parseAntigravityLine("")).toBeNull();
  expect(readRecords(fixture("transcript.jsonl")).length).toBe(9);
});

test("stream-json events: init, text delta, usage and result", () => {
  const ev = fixture("stream.jsonl").trim().split("\n").map(streamEvent);
  expect(ev[0]).toMatchObject({ event: "init", conversation: "749e63c9-0348-4cfb-928c-3fb44a37a560" });
  expect(ev[2]).toMatchObject({ event: "step_update", text: "stream", done: false });
  expect(ev[3]).toMatchObject({ done: true, usage: { input_tokens: 10732 } });
  expect(ev[4]).toMatchObject({ event: "result", status: "SUCCESS", text: "stream\n" });
  expect(streamEvent("nope")).toBeNull();
});

test("a transcript is found by the exact conversation id under the agent's home", () => {
  const home = mkdtempSync(join(tmpdir(), "an-agy-brain-")), id = "059e9f3d-d59d-425f-bd32-e95d0cfad6e7";
  const dir = join(home, ".gemini", "antigravity-cli", "brain", id, ".system_generated", "logs");
  mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, "transcript_full.jsonl"), fixture("transcript.jsonl"));
  expect(transcriptOf(home, id)).toBe(join(dir, "transcript_full.jsonl"));
  expect(transcriptOf(home, "other-conversation")).toBeNull();
  expect(transcriptOf(home, "../../etc")).toBeNull();
  expect(recordFiles(home)).toEqual([join(dir, "transcript_full.jsonl")]);
  expect(antigravityRuntime().cmd.hasConversation({ HOME: home }, "/p", id)).toBe(true);
  expect(antigravityRuntime().transcriptFile(join(home, ".gemini", "antigravity-cli", "brain"), id)).toBe(join(dir, "transcript_full.jsonl"));
});

test("envelope and usage parse", () => {
  const e = envelopeOf(fixture("envelope.json"))!;
  expect(usageOf(e.usage!)).toEqual({ input: 120, output: 30, cacheRead: 40, cacheWrite: 0, turns: 1 });
  expect(antigravityRuntime().tokens(e.usage!)).toEqual([120, 30, 40, 0, 0, 1]);
  expect(envelopeOf("not json")).toBeNull();
  expect(envelopeOf("[1]")).toBeNull();
  expect(envelopeOf("{}")).toMatchObject({ conversation: null, response: "", usage: null, turns: null });
});

test("usage windows: used percent from the share left, the epoch reset is none, an unknown window is skipped", () => {
  const l = limitsOf(JSON.parse(fixture("usage.json")), 100)!;
  expect(l.windows.map((w) => [w.key, w.hours])).toEqual([["gemini-weekly", 168], ["gemini-5h", 5], ["3p-5h", 5]]);
  expect(l.windows[0]!.pct).toBeCloseTo(56.72, 1);
  expect(l.windows[0]!.resetsAt).toBe(Date.parse("2026-12-08T06:54:52Z") / 1000);
  expect(l.windows[1]!.pct).toBe(100);
  expect(l.windows[2]).toMatchObject({ pct: 0, resetsAt: null });
  expect(limitsOf({ status: "ERROR" }, 1)).toBeNull();
  expect(limitsOf({ status: "SUCCESS", command: { data: { groups: [] } } }, 1)).toBeNull();
  expect(limitsOf(null, 1)).toBeNull();
});

test("config: login links point into the account folder only, hooks go to the workspace and its repo excludes them, foreign entries stay", () => {
  const home = mkdtempSync(join(tmpdir(), "an-agy-home-")), account = mkdtempSync(join(tmpdir(), "an-agy-acc-")), ws = mkdtempSync(join(tmpdir(), "an-agy-ws-"));
  Bun.spawnSync(["git", "-C", ws, "init", "-q"]);
  markAccount(account);
  mkdirSync(join(account, ".gemini", "antigravity-cli"), { recursive: true });
  writeFileSync(join(account, ".gemini", "antigravity-cli", "antigravity-oauth-token-unified"), "x"); // a token file as the CLI writes it
  const r = prepareConfig("a1", { project: ws }, { home, account, bun: "/bin/bun", repo: "/repo" });
  expect(r).toMatchObject({ dir: home, own: true, mcpServers: ["agentnet"] });
  expect(existsSync(join(home, "Library"))).toBe(false); // nothing under ~/Library of the home
  expect(readlinkSync(join(home, ".gemini", "antigravity-cli", "antigravity-oauth-token-unified"))).toBe(join(account, ".gemini", "antigravity-cli", "antigravity-oauth-token-unified"));
  expect(existsSync(join(home, ".gemini", "antigravity-unified-session"))).toBe(true);
  expect(lstatSync(join(home, ".gemini", "antigravity-unified-session")).isSymbolicLink()).toBe(false);
  const mcp = JSON.parse(readFileSync(join(home, ".gemini", "config", "mcp_config.json"), "utf8"));
  expect(mcp.mcpServers.agentnet).toMatchObject({ command: "/bin/bun", args: ["/repo/plugin/bridge/mcp.ts"], disabled: false });
  expect(existsSync(join(home, ".gemini", "config", "hooks.json"))).toBe(false);
  const hooks = JSON.parse(readFileSync(join(ws, ".agents", "hooks.json"), "utf8"));
  const h = hooks[HOOK_NAME];
  expect(Object.keys(h).sort()).toEqual(["PostToolUse", "PreInvocation", "PreToolUse", "SessionStart", "Stop", "enabled"]);
  expect(h.PreToolUse[0]).toMatchObject({ matcher: "*" });
  expect(h.PreToolUse[0].hooks[0]).toMatchObject({ type: "command", command: "/bin/bun /repo/plugin/bridge/hook.ts antigravity", timeout: 660 });
  expect(h.Stop[0]).toMatchObject({ type: "command", timeout: 5 });
  expect(statSync(join(ws, ".agents", "hooks.json")).mode & 0o777).toBe(0o600);
  expect(readFileSync(join(ws, ".git", "info", "exclude"), "utf8").split("\n").filter((l) => l === ".agents/hooks.json").length).toBe(1);
  expect(existsSync(join(ws, ".gitignore"))).toBe(false);
  expect(Bun.spawnSync(["git", "-C", ws, "status", "--short"], { stdout: "pipe" }).stdout.toString()).toBe("");
  // a second run keeps what someone else added and the exclude line stays one
  const f = join(home, ".gemini", "config", "mcp_config.json");
  writeFileSync(f, JSON.stringify({ mcpServers: { other: { command: "x" } }, keep: 1 }));
  prepareConfig("a1", { project: ws }, { home, account, bun: "/bin/bun", repo: "/repo" });
  const again = JSON.parse(readFileSync(f, "utf8"));
  expect(Object.keys(again.mcpServers).sort()).toEqual(["agentnet", "other"]);
  expect(again.keep).toBe(1);
  expect(readFileSync(join(ws, ".git", "info", "exclude"), "utf8").split("\n").filter((l) => l === ".agents/hooks.json").length).toBe(1);
});

test("linkLogin: links exactly the 3 login files of antigravity-cli, never the other files, idempotent, replaces a stale link", () => {
  const home = mkdtempSync(join(tmpdir(), "an-agy-home-")), account = mkdtempSync(join(tmpdir(), "an-agy-acc-"));
  const cli = join(".gemini", "antigravity-cli");
  mkdirSync(join(account, cli, "cache"), { recursive: true });
  mkdirSync(join(account, cli, "log"), { recursive: true });
  const login = ["antigravity-oauth-token-unified", "antigravity-oauth-token-unified-session"];
  const other = ["installation_id", "telemetry_force_disabled", "jetski_state.pbtxt", "conversation_summaries.db", join("cache", "onboarding.json"), join("log", "a.log")];
  for (const n of login) writeFileSync(join(account, cli, n), "t");
  for (const n of other) writeFileSync(join(account, cli, n), "o");
  markAccount(account); // the marker in the account
  writeFileSync(join(account, ".gemini", "stray.json"), "s"); // not a named login file
  // a stale link to an old place
  mkdirSync(join(home, cli), { recursive: true });
  symlinkSync("/nonexistent/old", join(home, cli, login[0]!));
  linkLogin(home, account);
  linkLogin(home, account); // idempotent
  for (const n of login) {
    expect(lstatSync(join(home, cli, n)).isSymbolicLink()).toBe(true);
    expect(readlinkSync(join(home, cli, n))).toBe(join(account, cli, n));
  }
  for (const n of other) expect(existsSync(join(home, cli, n))).toBe(false);
  expect(existsSync(join(home, cli, "cache"))).toBe(false);
  expect(existsSync(join(home, ".gemini", "stray.json"))).toBe(false);
  expect(lstatSync(join(home, ".gemini", "antigravity-unified-session")).isSymbolicLink()).toBe(false);
  expect(lstatSync(join(home, cli)).isSymbolicLink()).toBe(false);
  // a missing account file makes no dangling link
  const home2 = mkdtempSync(join(tmpdir(), "an-agy-home-"));
  linkLogin(home2, mkdtempSync(join(tmpdir(), "an-agy-acc-")));
  expect(existsSync(join(home2, cli))).toBe(false);
});

test("syncLogin copies a renamed login file back to the account and relinks it", async () => {
  const home = mkdtempSync(join(tmpdir(), "an-agy-home-")), account = mkdtempSync(join(tmpdir(), "an-agy-acc-"));
  const rel = join(".gemini", "antigravity-cli", "antigravity-oauth-token-unified"), homeFile = join(home, rel), accountFile = join(account, rel);
  mkdirSync(dirname(accountFile), { recursive: true });
  writeFileSync(accountFile, "old-token");
  utimesSync(accountFile, new Date(1_000), new Date(1_000));
  linkLogin(home, account);
  const replacement = `${homeFile}.replacement`;
  writeFileSync(replacement, "refreshed-token");
  utimesSync(replacement, new Date(2_000), new Date(2_000));
  renameSync(replacement, homeFile); // the CLI atomically replaces the symlink with a real file

  const { syncLogin } = await import("./antigravityConfig");
  await syncLogin(home, account);

  expect(readFileSync(accountFile, "utf8")).toBe("refreshed-token");
  expect(statSync(accountFile).mode & 0o777).toBe(0o600);
  expect(lstatSync(homeFile).isSymbolicLink()).toBe(true);
  expect(readlinkSync(homeFile)).toBe(accountFile);
});

test("syncLogin keeps the newest of two agents syncing at once", async () => {
  const account = mkdtempSync(join(tmpdir(), "an-agy-acc-"));
  const rel = join(".gemini", "antigravity-cli", "antigravity-oauth-token-unified"), accountFile = join(account, rel);
  mkdirSync(dirname(accountFile), { recursive: true });
  writeFileSync(accountFile, "old-token");
  utimesSync(accountFile, new Date(1_000), new Date(1_000));
  const agents = ["older", "newer"].map((name) => {
    const home = mkdtempSync(join(tmpdir(), `an-agy-${name}-`)), homeFile = join(home, rel);
    linkLogin(home, account);
    const replacement = `${homeFile}.replacement`;
    writeFileSync(replacement, `${name}-token`);
    const timestamp = name === "newer" ? 4_000 : 3_000;
    utimesSync(replacement, new Date(timestamp), new Date(timestamp));
    renameSync(replacement, homeFile);
    return { home, homeFile };
  });
  const { syncLogin } = await import("./antigravityConfig");

  await Promise.all(agents.map(({ home }) => syncLogin(home, account)));

  expect(readFileSync(accountFile, "utf8")).toBe("newer-token");
  for (const { homeFile } of agents) {
    expect(lstatSync(homeFile).isSymbolicLink()).toBe(true);
    expect(readlinkSync(homeFile)).toBe(accountFile);
  }
});

test("onboarding and trust: the first-run menu and the trust question are answered by our own files; foreign keys stay; nothing is linked to the account", () => {
  const home = mkdtempSync(join(tmpdir(), "an-agy-home-")), account = mkdtempSync(join(tmpdir(), "an-agy-acc-")), ws = mkdtempSync(join(tmpdir(), "an-agy-ws-"));
  const cli = join(account, ".gemini", "antigravity-cli");
  mkdirSync(join(cli, "cache"), { recursive: true });
  writeFileSync(join(cli, "cache", "onboarding.json"), JSON.stringify({ onboardingComplete: false }));
  // an old link to the account state is replaced by a real file
  mkdirSync(join(home, ".gemini", "antigravity-cli", "cache"), { recursive: true });
  symlinkSync(join(cli, "cache", "onboarding.json"), onboardingFile(home));
  writeFileSync(settingsFile(home), JSON.stringify({ trustedWorkspaces: ["/old"], theme: "dark" }));
  for (let i = 0; i < 2; i++) prepareConfig("a1", { project: ws }, { home, account, bun: "/bin/bun", repo: "/repo" }); // idempotent
  expect(lstatSync(onboardingFile(home)).isSymbolicLink()).toBe(false);
  expect(JSON.parse(readFileSync(onboardingFile(home), "utf8"))).toEqual({ consumerOnboardingComplete: true, enterpriseOnboardingComplete: true, onboardingComplete: true });
  expect(JSON.parse(readFileSync(join(cli, "cache", "onboarding.json"), "utf8"))).toEqual({ onboardingComplete: false }); // the account file is untouched
  expect(JSON.parse(readFileSync(settingsFile(home), "utf8"))).toEqual({ trustedWorkspaces: ["/old", ws], theme: "dark" });
  expect(lstatSync(join(home, ".gemini", "antigravity-cli", "cache")).isSymbolicLink()).toBe(false);
  // no workspace: onboarded, but no trust entry
  const home2 = mkdtempSync(join(tmpdir(), "an-agy-home-"));
  writeConfig(home2, { bun: "/bin/bun", bridge: "/repo/plugin/bridge" }, null);
  expect(existsSync(onboardingFile(home2))).toBe(true);
  expect(existsSync(settingsFile(home2))).toBe(false);
});

test("the MCP entry carries no env block: agy does not expand $VAR, so the server must inherit AGENTNET_URL and AGENTNET_TOKEN_FILE from the start env", () => {
  const home = mkdtempSync(join(tmpdir(), "an-agy-home-"));
  writeConfig(home, { bun: "/bin/bun", bridge: "/repo/plugin/bridge" }, null);
  const e = JSON.parse(readFileSync(join(home, ".gemini", "config", "mcp_config.json"), "utf8")).mcpServers.agentnet;
  expect(e).toEqual({ command: "/bin/bun", args: ["/repo/plugin/bridge/mcp.ts"], disabled: false });
});

test("config: a workspace that is no repo gets the hooks file and no exclude; no workspace gets none", () => {
  const home = mkdtempSync(join(tmpdir(), "an-agy-home-")), account = mkdtempSync(join(tmpdir(), "an-agy-acc-")), ws = mkdtempSync(join(tmpdir(), "an-agy-ws-"));
  prepareConfig("a1", { project: ws }, { home, account, bun: "/bin/bun", repo: "/repo" });
  expect(existsSync(join(ws, ".agents", "hooks.json"))).toBe(true);
  expect(writeConfig(home, { bun: "/bin/bun", bridge: "/repo/plugin/bridge" }, null).hooks).toBeNull();
});

test("connect: login and status run with HOME = the account folder and the file token store; the owner home is not used", async () => {
  const acc = mkdtempSync(join(tmpdir(), "an-agy-acc-")), saved = process.env.AGENTNET_ANTIGRAVITY_ACCOUNT_HOME;
  process.env.AGENTNET_ANTIGRAVITY_ACCOUNT_HOME = acc;
  try {
    expect(antigravityConnect.home()).toBe(acc);
    expect(antigravityConnect.sharedHome).toBeUndefined();
    expect(antigravityConnect.env(acc)).toMatchObject({ HOME: acc, AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "1", AGY_CLI_DISABLE_AUTO_UPDATE: "true" });
    expect(antigravityConnect.status.argv!({})).toEqual(["agy", "login", "--status"]);
    expect(antigravityConnect.paste!.localBrowser!.argv({})).toEqual(["agy", "login"]);
    antigravityConnect.remember!(acc);
    expect(existsSync(join(acc, ".gemini", "antigravity-unified-session"))).toBe(true);
    // the fake CLI sees the account HOME and the flag
    const out = mkdtempSync(join(tmpdir(), "an-agy-")), p = Bun.spawn([join(FIX, "fake-agy"), "login", "--status"], { env: { ...process.env, ...antigravityConnect.env(acc), FAKE_AGY_OUT: out, FAKE_AGY_SIGNED: "yes" }, stdout: "pipe" });
    await new Response(p.stdout).text(); await p.exited;
    expect(readFileSync(join(out, "home"), "utf8").trim()).toBe(acc);
    expect(readFileSync(join(out, "store"), "utf8").trim()).toBe("1");
  } finally { if (saved === undefined) delete process.env.AGENTNET_ANTIGRAVITY_ACCOUNT_HOME; else process.env.AGENTNET_ANTIGRAVITY_ACCOUNT_HOME = saved; }
});

test("a send to an agent that does not exist is refused, not typed", async () => {
  const rt = antigravityRuntime();
  expect(await rt.send({ agent: "no-such", session: "s", pid: null, conversation: null, project: null }, { text: "x", queued: false })).toMatchObject({ ok: false });
});

test("prepareConfig makes the agent's own HOME: the short list is linked, the owner's .gemini and .agents are not", () => {
  const real = mkdtempSync(join(tmpdir(), "an-real-")), home = join(mkdtempSync(join(tmpdir(), "an-agyh-")), "h"), acct = mkdtempSync(join(tmpdir(), "an-acct-"));
  writeFileSync(join(real, ".gitconfig"), "[user]\n"); mkdirSync(join(real, ".gemini", "config"), { recursive: true }); mkdirSync(join(real, ".agents", "skills", "owner-skill"), { recursive: true });
  const old = process.env.AGENTNET_REAL_HOME; process.env.AGENTNET_REAL_HOME = real;
  try { prepareConfig("a1", { project: null }, { home, account: acct, bun: "/bin/bun", repo: "/repo" }); } finally { if (old === undefined) delete process.env.AGENTNET_REAL_HOME; else process.env.AGENTNET_REAL_HOME = old; }
  expect(readlinkSync(join(home, ".gitconfig"))).toBe(join(real, ".gitconfig"));
  expect(existsSync(join(home, ".agents"))).toBe(false);
  expect(existsSync(join(home, ".gemini", "config", "skills"))).toBe(false); // the owner's skills are not here
});

test("protocol: caps.protocol acp, a process under agentd, no hooks file in the workspace", async () => {
  const { antigravityRuntime } = await import("./antigravity");
  const rt = antigravityRuntime();
  expect(rt.caps).toMatchObject({ protocol: "acp", process: true });
  expect(typeof rt.protocolStart).toBe("function");
});

test("protocolStart reads the start command: conversation, model, prompt, own home, full access", async () => {
  const { antigravityProtocolStart } = await import("./antigravity");
  let argv: string[] = [], model: string | null | undefined;
  const s = antigravityProtocolStart(["agy", "--conversation", "C1", "--model", "m1", "--gemini_dir=/h/.gemini", "--dangerously-skip-permissions", "-i", "do it"], {}, (o) => { argv = o.argv; model = o.model; return {} as any; });
  expect(s).toMatchObject({ resume: "C1", model: "m1", prompt: "do it" });
  expect(model).toBe("m1"); // AGENT-1281: the model reaches the ACP agent
  expect(argv).toEqual(["agy", "acp", "--gemini_dir=/h/.gemini", "--dangerously-skip-permissions"]);
  const t = antigravityProtocolStart(["agy", "--gemini_dir=/h/.gemini", "--mode", "plan"], {}, (o) => { argv = o.argv; return {} as any; });
  expect(t.resume).toBeNull(); expect(t.prompt).toBeNull();
  expect(argv).toEqual(["agy", "acp", "--gemini_dir=/h/.gemini"]);
});

// AGENT-1281: a protocol agent gets the agentnet server in session/new only. A second copy in mcp_config.json doubled every tool (agy names it agentnet_<hash>)
// and the boot turn checked both inboxes. Other entries stay; an old home's agentnet entry goes.
test("protocol: prepareConfig with bridgeMcp false writes no agentnet entry, drops an old one, keeps the others", () => {
  const home = mkdtempSync(join(tmpdir(), "an-agy-home-")), account = mkdtempSync(join(tmpdir(), "an-agy-acc-"));
  const f = join(home, ".gemini", "config", "mcp_config.json");
  mkdirSync(join(home, ".gemini", "config"), { recursive: true });
  writeFileSync(f, JSON.stringify({ mcpServers: { agentnet: { command: "old" }, other: { command: "x" } } }));
  const r = prepareConfig("a1", { project: null }, { home, account, bun: "/bin/bun", repo: "/repo", bridgeMcp: false });
  expect(r.mcpServers).toEqual(["agentnet"]); // the session still has it
  expect(Object.keys(JSON.parse(readFileSync(f, "utf8")).mcpServers)).toEqual(["other"]);
});
