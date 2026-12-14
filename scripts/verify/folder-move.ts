// Move 7 step 2a (G1035): does `--resume` find the same conversation after an agent folder moves? A scratch proof; no real folder moves.
//   AGENTNET_HOME=$(mktemp -d) AGENTNET_PORT=3198 bun scripts/verify/folder-move.ts <repo>
// Two layout-B agents run on a stand-in claude (folder-move/claude) in a scratch home. U stays. M is put to sleep, its folders are moved to the
// target layout (docs/research/provider-agnostic.md §3), and it wakes through the server's own start path. A third run moves M's work folder
// with no old path left, to show the check can see a loss. Never run it on the live home or on :3096. The real HOME and CLAUDE_CONFIG_DIR are never used.
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, readlinkSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";

const repo = resolve(process.argv[2] ?? "."), home = process.env.AGENTNET_HOME ?? "", port = Number(process.env.AGENTNET_PORT);
if (!home || home.startsWith(join(homedir(), ".local/share/agentnet")) || !port || port === 3096) { console.error("refused: set AGENTNET_HOME to a scratch folder and AGENTNET_PORT to a free port other than 3096"); process.exit(2); }
const scratch = realpathSync(mkdtempSync(join(tmpdir(), "an-foldermove-")));
const bin = join(scratch, "bin"); mkdirSync(bin); cpSync(join(import.meta.dir, "folder-move", "claude"), join(bin, "claude"));
const fakeHome = join(scratch, "user"); mkdirSync(fakeHome);
process.env.HOME = fakeHome; process.env.PATH = `${bin}:/opt/homebrew/bin:${process.env.PATH}`;
process.env.AGENTNET_SWEEP = "0"; process.env.AGENTNET_RESTART_STANDING = "0"; process.env.AGENTNET_REQUIRE_GOAL = "0"; process.env.AGENTNET_REQUIRE_GOAL_ID = "0"; process.env.AGENTNET_AUTH_CHECK = "0";
for (const k of ["AGENTNET_TOKEN_FILE", "AGENTNET_URL", "AGENTNET_ROOT_TOKEN_FILE", "TMUX", "TMUX_PANE"]) delete process.env[k];
process.env.AGENTNET_TMUX_SOCKET_PREFIX = `scratch-${process.pid}-`; process.env.AGENTNET_HOMES = join(scratch, "homes");
process.env.AGENTNET_AGENTS_DIR = join(scratch, "agents"); process.env.AGENTNET_PLUGIN_DIR = ""; process.env.AGENTNET_BRAINS_DIR = "/nonexistent"; process.env.AGENTNET_SHIPPED_BRAINS_DIR = "/nonexistent";
process.env.CLAUDE_CONFIG_DIR = join(home, "claude-config"); process.env.AGENTNET_CLAUDE_HOME = process.env.CLAUDE_CONFIG_DIR;

const at = (p: string) => import(join(repo, p));
const { buildApp, makeFetch } = await at("src/server"), { ROOT } = await at("src/core/config"), { ensureSecrets } = await at("src/core/auth");
const store = await at("src/net/store"), rtm = await at("src/runtime"), sleepMod = await at("src/net/sleep");
ensureSecrets(); store.ensureSchema();
// an account secret and a complete base, a setup per type: the agents get a folder of their own (layout B)
const fs = await import("node:fs");
fs.mkdirSync(join(ROOT, "accounts", "main"), { recursive: true }); fs.writeFileSync(join(ROOT, "accounts", "main", "oauth-token"), "x-test-not-a-secret\n", { mode: 0o600 });
fs.mkdirSync(join(ROOT, "claude", "base"), { recursive: true }); fs.writeFileSync(join(ROOT, "claude", "base", "settings.json"), "{}"); fs.writeFileSync(join(ROOT, "claude", "base", ".complete"), "");
const agentsSetup = process.env.AGENTNET_AGENTS_DIR!;
mkdirSync(join(agentsSetup, "base"), { recursive: true }); writeFileSync(join(agentsSetup, "base", "setup.json"), "{}"); writeFileSync(join(agentsSetup, "base", "rules.md"), "base rules\n");
mkdirSync(join(agentsSetup, "types", "dev"), { recursive: true }); const def = join(agentsSetup, "types", "dev", "setup.json"); writeFileSync(def, JSON.stringify({ account: "main" }));
const server = Bun.serve({ hostname: "127.0.0.1", port, fetch: makeFetch(buildApp()), idleTimeout: 0 });
const until = async (what: string, f: () => boolean, ms = 90_000) => { for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(500)) if (f()) return; throw new Error(`timeout: ${what}`); };
const row = (name: string) => store.all().find((s: { name: string; life: string }) => s.name === name && s.life !== "gone" && s.life !== "failed");
const project = join(scratch, "project"); mkdirSync(project); Bun.spawnSync(["git", "init", "-q", project]); Bun.spawnSync(["git", "-C", project, "-c", "user.email=a@b", "-c", "user.name=a", "commit", "-q", "--allow-empty", "-m", "init"]);
const env = { PATH: process.env.PATH!, HOME: fakeHome, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR!, TERM: "xterm-256color", AGENTNET_HOME: home, AGENTNET_PORT: String(port), AGENTNET_SWEEP: "0", AGENTNET_HOMES: process.env.AGENTNET_HOMES!, AGENTNET_AGENTS_DIR: agentsSetup, AGENTNET_TMUX_SOCKET_PREFIX: process.env.AGENTNET_TMUX_SOCKET_PREFIX!, AGENTNET_AUTH_CHECK: "0" };
const run = async (cmd: string[]) => { const p = Bun.spawn(cmd, { env, stdout: "pipe", stderr: "pipe" }); const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]); return { code: await p.exited, out, err }; };
const tree = (d: string, depth = 0): string[] => { try { return readdirSync(d).sort().flatMap((n) => { const p = join(d, n), l = lstatSync(p); return [`${"  ".repeat(depth)}${n}${l.isSymbolicLink() ? " -> " + readlinkSync(p) : l.isDirectory() ? "/" : ""}`, ...(l.isDirectory() && depth < 4 ? tree(p, depth + 1) : [])]; }); } catch { return []; } };

const logFile = join(ROOT, "agents", "stub-claude.log");
type Start = { agent: string; event: string; argv: string[]; cwd: string; resume: string | null; refused?: string; found: boolean; file: string | null; sha256: string | null; trustAnswered: boolean };
const starts = (n: string): Start[] => { try { return readFileSync(logFile, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((e) => e.agent === n && e.event === "start"); } catch { return []; } };
const sha = (f: string | null) => { try { return f ? createHash("sha256").update(readFileSync(f)).digest("hex") : null; } catch { return null; } };
const rootToken = readFileSync(join(ROOT, "run", "root.token"), "utf8").trim();
const liveCost = await at("src/runtime/liveCost");
const { FeedParser } = await at("src/net/feed");
const h8 = (x: string) => createHash("sha256").update(x).digest("hex").slice(0, 12);
/** What the server shows for the agent: its transcript file, its feed (the parser the chat uses), the history route, the cost read from the file. `r`: the row as it was while the agent ran. */
const shown = async (n: string, r: { id: string; session: string; project: string; pid: number } = row(n)) => {
  const file = rtm.transcriptFileOf({ id: r.id, name: n, session: r.session, project: r.project, pid: r.pid }) as string | null;
  const fp = file ? new FeedParser(file, n, undefined, 0) : null; if (fp) await fp.updateYielding();
  const items = fp?.items ?? [], last = items[items.length - 1]?.id ?? "";
  const hist = await fetch(`http://127.0.0.1:${port}/api/v1/agentnet/agents/${n}/history?before=${encodeURIComponent(last)}`, { headers: { authorization: `Bearer ${rootToken}` } }).then((x) => x.text()).catch((e) => String(e));
  const sc = file ? new liveCost.UsageScan(file) : null; sc?.update();
  return { session: r.session as string, file, sha: sha(file), feed: `${h8(JSON.stringify(items))} (${items.length} items)`, history: `${h8(hist)} (${(() => { try { return JSON.parse(hist).items.length; } catch { return "err"; } })()} items)`, cost: sc ? JSON.stringify(sc.read()) : "no file" };
};
const homeOf = (n: string) => join(process.env.AGENTNET_HOMES!, "agents", "temp", n, n, "current");

// The moves. Each takes a stopped agent's session folder (layout B: config/, repo/) to the target layout of §3: agentnet/, work/, provider/claude-code/.
// Scratch folders only. `layout: 2` goes to agentnet/session.json. A real move would do the same steps in this order.
const slug = (p: string) => p.replace(/[^A-Za-z0-9]/g, "-");
type Move = (h: string, conversation: string) => void;
function common(h: string, conversation: string) {
  mkdirSync(join(h, "agentnet"), { recursive: true }); mkdirSync(join(h, "provider"), { recursive: true });
  renameSync(join(h, "config"), join(h, "provider", "claude-code")); symlinkSync(join("provider", "claude-code"), join(h, "config")); // CLAUDE_CONFIG_DIR keeps its old path
  writeFileSync(join(h, "agentnet", "session.json"), JSON.stringify({ layout: 2, provider: "claude-code", conversation }) + "\n");
}
const repair = (h: string) => Bun.spawnSync(["git", "-C", join(h, "work"), "worktree", "repair"]); // a moved worktree: its two pointers are fixed
const moves: Record<string, { what: string; move: Move }> = {
  moveu: { what: "U: not moved (control)", move: () => {} },
  movea: { what: "A: work/ is the real folder, old repo/ is a symlink to it; nothing else", move: (h, c) => { common(h, c); renameSync(join(h, "repo"), join(h, "work")); symlinkSync("work", join(h, "repo")); repair(h); } },
  movem: { what: "M: as A, and the transcript folder and the trust entry follow the new real path", move: (h, c) => {
    const cfg = join(h, "config"), oldReal = realpathSync(join(h, "repo")); common(h, c); renameSync(join(h, "repo"), join(h, "work")); symlinkSync("work", join(h, "repo")); repair(h);
    const newReal = realpathSync(join(h, "work")), proj = join(cfg, "projects"); // cfg is the symlink: it reaches provider/claude-code
    renameSync(join(proj, slug(oldReal)), join(proj, slug(newReal))); symlinkSync(slug(newReal), join(proj, slug(oldReal))); // the old name stays: the server still builds it from the old path
    const st = join(cfg, ".claude.json"), j = existsSync(st) ? JSON.parse(readFileSync(st, "utf8")) : {}; j.projects = { ...j.projects, [newReal]: j.projects?.[oldReal] ?? { hasTrustDialogAccepted: true } }; writeFileSync(st, JSON.stringify(j));
  } },
  moveb: { what: "B (Way B, recommended): repo/ stays the real folder, work/ is a symlink to it", move: (h, c) => { common(h, c); symlinkSync("repo", join(h, "work")); } },
  movet: { what: "T (trap): work folder renamed to work/, no old path left", move: (h, c) => { common(h, c); renameSync(join(h, "repo"), join(h, "work")); repair(h); } },
};
const names = Object.keys(moves);
let code = 0;
const rows: Record<string, any>[] = [];
try {
  for (const n of names) {
    const sp = await run([join(repo, "bin", "agentnet"), "spawn", n, "--model", "haiku", "--project", project, "--project-ok", "--def", def, "--job", "Reply with the single word ready, then wait.", "--no-wait"]);
    if (sp.code !== 0) { console.error((sp.out + sp.err).slice(-1500)); throw new Error(`spawn ${n} failed`); }
  }
  await until("all live", () => names.every((n) => !!row(n)?.pid && !!row(n)?.session && starts(n).length >= 1));
  await Bun.sleep(2000);
  for (const n of names) {
    const rowThen = { ...row(n) }, before = await shown(n), beforeStart = starts(n).length, h = homeOf(n), m = moves[n]!;
    console.log(`\n== ${m.what}\nbefore the move:\n${tree(h).map((l) => "  " + l).join("\n")}`);
    const sl = await sleepMod.sleepAgent(n); await until(`${n} asleep`, () => !!row(n)?.asleepAt);
    m.move(h, before.session);
    console.log(`after the move:\n${tree(h).map((l) => "  " + l).join("\n")}`);
    const woke = sleepMod.wakeAgent(n); await until(`${n} start after wake`, () => starts(n).length > beforeStart); await Bun.sleep(4000);
    const all = starts(n), s = all[beforeStart]!, again = all.length > beforeStart + 1 ? all[beforeStart + 1]! : null, after = await shown(n, rowThen as any);
    const r = {
      agent: n, variant: m.what, sleep: sl.ok, woke: !!woke,
      resumeArg: s.argv.includes("--resume") ? s.argv[s.argv.indexOf("--resume") + 1] : null,
      sameResumeId: s.resume === before.session, standInFoundTranscript: s.found, shaBefore: before.sha, shaStandIn: s.sha256, shaEqual: !!before.sha && before.sha === s.sha256,
      noTrustQuestion: s.trustAnswered, feedBefore: before.feed, feedAfter: after.feed, feedEqual: before.feed === after.feed, historyBefore: before.history, historyAfter: after.history, historyEqual: before.history === after.history,
      costEqual: before.cost === after.cost, cost: after.cost, startedFresh: !!again && again.resume === null, cwdOfStart: s.cwd, refused: s.refused ?? null,
      cwdInScratch: s.cwd === scratch || s.cwd.startsWith(scratch + "/"), fileSeen: s.file,
    };
    rows.push(r); console.log(JSON.stringify(r, null, 1));
  }
  const ok = (b: boolean) => (b ? "PASS" : "FAIL");
  // The gate (G1035): the same conversation = the stand-in found the transcript the --resume id names AND its sha256 equals the file before the move. Trust, feed, history and cost are info columns.
  const same = (r: any) => r.standInFoundTranscript && r.shaEqual;
  console.log("\nverdict (PASS = the moved agent resumed the same conversation: transcript found and sha256 equal)");
  console.log("agent | way | same conversation | transcript found | sha256 equal | cwd in scratch | info: resume id | trust kept | feed | history | cost");
  for (const r of rows) console.log(`${r.agent} | ${r.variant.split(":")[0]} | ${ok(same(r))} | ${ok(r.standInFoundTranscript)} | ${ok(r.shaEqual)} | ${r.cwdInScratch ? "PASS" : r.refused ? "refused by the stand-in" : "FAIL"} | ${ok(r.sameResumeId)} | ${ok(r.noTrustQuestion)} | ${ok(r.feedEqual)} | ${ok(r.historyEqual)} | ${ok(r.costEqual)}`);
  const want: Record<string, boolean> = { moveu: true, movem: true, moveb: true, movea: false, movet: false }; // the expected outcome of each variant
  const bad = Object.entries(want).filter(([n, w]) => same(rows.find((r) => r.agent === n)) !== w);
  console.log(bad.length ? `UNEXPECTED: ${bad.map(([n]) => n).join(", ")}` : "as expected: U, M and B (Way B, recommended) keep the conversation; A and T lose it");
  // G5: no start ran in a folder outside the scratch folder, except one the stand-in refused (it wrote nothing).
  const out = rows.filter((r) => !r.cwdInScratch && !r.refused);
  if (out.length) { console.log(`CWD OUTSIDE SCRATCH: ${out.map((r) => `${r.agent} ${r.cwdOfStart}`).join(", ")}`); code = 1; }
  if (bad.length) code = 1;
} catch (e) { console.error(String(e)); code = 1; } finally {
  for (const n of names) { await run([join(repo, "bin", "agentnet"), "despawn", n, "--reason", "folder move proof"]); await run(["tmux", "-L", `${process.env.AGENTNET_TMUX_SOCKET_PREFIX}${n}`, "kill-server"]); }
  server.stop(true); fs.rmSync(scratch, { recursive: true, force: true }); // the scratch folders only; the caller removes its AGENTNET_HOME
}
process.exit(code);
