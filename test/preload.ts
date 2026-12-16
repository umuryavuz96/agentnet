// The GitHub guard comes first: no later import may see the owner's gh login.
import { START } from "./gh-guard";
import { afterAll, afterEach, beforeEach } from "bun:test";
import { assertNotLive, isolateHome } from "./home-guard";
// Every temp folder a test makes (mkdtemp under tmpdir(): an-home-*, an-data-*, ...) goes into one folder per run, removed when the
// run exits, so a suite leaves nothing in /tmp (69 test prefixes left ~1000 folders there before, BRIEF-disk-gc 2026-12-02).
import { runTempDir } from "./run-tmp";
runTempDir();
// No test resolves a live data home: every run gets a fresh temp one before any file can import the config (the shell's own
// AGENTNET_HOME is replaced), and the run fails at its end if the config was resolved to a live one anyway.
const LIVE_HOMES = isolateHome();
afterAll(async () => { assertNotLive((await import("../src/core/config")).ROOT, LIVE_HOMES); });
// The caller's shell reaches no test: every inherited AGENTNET_ and tmux variable goes, also from the copy that a spawn without
// an env gets (gh-guard.ts START). AGENTNET_SWEEP stays: CI and the release scripts set it for a whole run.
const REAL_CHROME = process.env.AGENTNET_REAL_CHROME === "1"; // the one switch that lets a test start the real Chrome (test/real-chrome.ts)
for (const env of [process.env, START]) for (const k of Object.keys(env)) if (/^(AGENTNET_(?!HOME$|SWEEP$)|TMUX$|TMUX_PANE$)/.test(k)) delete env[k];
START.AGENTNET_HOME = process.env.AGENTNET_HOME;
// No test starts the real Chrome: AGENTNET_CHROME is the fake (test/fixtures/fake-chrome), unless AGENTNET_REAL_CHROME=1. A throwaway
// profile never reaches the keychain (src/net/browser/chrome.ts MOCK_KEYCHAIN). test/no-real-chrome.test.ts guards this.
if (REAL_CHROME) process.env.AGENTNET_REAL_CHROME = "1"; else process.env.AGENTNET_CHROME = join(import.meta.dir, "fixtures", "fake-chrome");
process.env.AGENTNET_FAKE_BUN = process.execPath;
process.env.AGENTNET_MOCK_KEYCHAIN = "1";
process.env.AGENTNET_ADOPT = "on"; // the hidden adopt and import routes (src/server.ts) stay under test; a test of the default deletes it
// Old tests spawn agents and teams without a goal: the goal rule is off here. Tests of the rule set AGENTNET_REQUIRE_GOAL=1 themselves.
process.env.AGENTNET_REQUIRE_GOAL = "0";
process.env.AGENTNET_REQUIRE_GOAL_ID = "0"; // the goal id rule (ownerAsks.ts goalRequired) too; test/owner-chain.test.ts turns it on
process.env.AGENTNET_TASK_STRICT = "0"; // strict task rules (docs/task-discipline.md) are off by default in tests; test/discipline.test.ts turns them on
// Auth house flags (src/core/auth.ts): a test that turns one on gets it cleared after itself.
afterEach(() => { delete process.env.AGENTNET_PANEL_LOGIN; delete process.env.AGENTNET_LOOPBACK_ROOT; });
// Tests never read the live Claude usage of the shell they run in (an agent shell exports these; in reserve mode every routed spawn was a 409).
// A test file that sets and then deletes USAGE_GUARD_FILE must not let the next file fall back to ~/.claude: it is put back before each test.
const NO_USAGE = "/nonexistent/agentnet-test-usage.json";
process.env.USAGE_GUARD_FILE ??= NO_USAGE;
beforeEach(() => { process.env.USAGE_GUARD_FILE ??= NO_USAGE; });
// Tests never load the owner's brains (~/.agents/brains): brains are off unless a test points AGENTNET_BRAINS_DIR at its own folder.
const NO_BRAINS = "/nonexistent/agentnet-test-brains";
process.env.AGENTNET_BRAINS_DIR = NO_BRAINS;
beforeEach(() => { process.env.AGENTNET_BRAINS_DIR ??= NO_BRAINS; });
// The same for the types and the library (~/.agents/types, library, base: agentEnv.ts).
const NO_AGENTS = "/nonexistent/agentnet-test-agents";
process.env.AGENTNET_AGENTS_DIR = NO_AGENTS;
process.env.AGENTNET_HOMES = join(NO_AGENTS, "homes"); // the homes of agents with a setup of their own: never the real folder
beforeEach(() => { process.env.AGENTNET_AGENTS_DIR ??= NO_AGENTS; process.env.AGENTNET_HOMES ??= join(NO_AGENTS, "homes"); });
// The brains shipped in config/brains are off in tests too, for the same reason; test/brains-layers.test.ts points this at its own folder.
process.env.AGENTNET_SHIPPED_BRAINS_DIR = NO_BRAINS;
beforeEach(() => { process.env.AGENTNET_SHIPPED_BRAINS_DIR ??= NO_BRAINS; });
// Tests never ask the real Claude Code whether it is signed in; src/runtime/signin.test.ts turns the check on with a stub claude.
process.env.AGENTNET_AUTH_CHECK = "0";
// Tests never call the real Claude CLI for the size of a job (scripts/router-complexity.py reads AGENTNET_CLAUDE_BIN): the reader finds
// no binary and the picker takes its default tier, unless a test points the variable at its own stub.
const NO_CLAUDE = "/nonexistent/agentnet-test-claude";
process.env.AGENTNET_CLAUDE_BIN = NO_CLAUDE;
beforeEach(() => { process.env.AGENTNET_CLAUDE_BIN ??= NO_CLAUDE; });
// Tests never hit the lead layer limits (src/net/hierarchy.ts leads: max_agents 14, real free memory) unless a test points
// AGENTNET_HIERARCHY_FILE at its own file: suites spawn more agents than that, and free memory differs per machine.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const NO_LIMITS = join(mkdtempSync(join(tmpdir(), "an-hier-nolimits-")), "hierarchy.json");
writeFileSync(NO_LIMITS, JSON.stringify({ ...JSON.parse(readFileSync(join(import.meta.dir, "..", "config", "hierarchy.example.json"), "utf8")), leads: { max_parallel: 1e6, max_agents: 1e6, min_free_gb: 0, fix_rounds: 2 } }));
process.env.AGENTNET_HIERARCHY_FILE = NO_LIMITS;
beforeEach(() => { process.env.AGENTNET_HIERARCHY_FILE ??= NO_LIMITS; });
// Tests never run the real Antigravity CLI: a spawn now reads every provider's usage (src/net/providerSnapshot.ts), and `agy usage` would
// write into accounts/antigravity-main. A test of that adapter points these variables at its own stub and folder.
const NO_AGY = "/nonexistent/agentnet-test-agy";
process.env.AGENTNET_ANTIGRAVITY_BIN ??= NO_AGY;
beforeEach(() => { process.env.AGENTNET_ANTIGRAVITY_BIN ??= NO_AGY; });
