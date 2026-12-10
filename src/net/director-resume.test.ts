// Director resume and reset (SPEC-director-resume-reset-2026-11-10). Never spawns tmux or claude: every start/stop goes through stubs.
import { describe, expect, test, beforeAll } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "sd-agentnet-"));
delete process.env.TMUX;
const { launchSettings } = await import("./statusLineSettings");
const { sq } = await import("./director");
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase } = await import("../core/db");
const { tracing } = await import("../core/http");
type Env = import("../core/http").Env;
const st = await import("./store");
const rt = await import("./routes");
const dr = await import("./director");

const app = new Hono<Env>(); app.use("*", tracing);
const api = new Hono<Env>(); rt.agentnetRoutes(api); dr.directorRoutes(api); app.route("/api/v1", api);
let rootTok = "";
const call = (method: string, path: string, body?: unknown) =>
  app.request(`/api/v1${path}`, { method, headers: { authorization: `Bearer ${rootTok}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
const director = async () => (await (await call("GET", "/agent-director")).json()) as Record<string, unknown>;

beforeAll(() => {
  useDatabase(new Database(":memory:")); st._reset();
  rootTok = rt.createAgent({ name: "root", job: "director", by: "test" }).token;
});

describe("A: /exit leaves the director offline, not forgotten", () => {
  test("hello then bye: hadRoot true, root false", async () => {
    await call("POST", "/agentnet/hello", { session: "s1", pid: 41001 });
    expect((await director()).root).toBe(true);
    await call("POST", "/agentnet/bye", { reason: "exit" });
    const d = await director();
    expect(d.root).toBe(false);
    expect(d.hadRoot).toBe(true);
    expect(st.get("root#1")?.life).toBe("gone");
  });
});

describe("B: resume the last session", () => {
  const all = { bun: true, claude: true, tmux: true, python3: true };
  const dir = mkdtempSync(join(tmpdir(), "dir-"));
  const ID = "0f1e2d3c-1111-2222-3333-444455556666";
  const run = (calls: string[][]) => (c: string, a: string[]) => { calls.push([c, ...a]); return { status: 0 }; };
  test("directorCommand adds --resume after --plugin-dir, quoted", () => {
    expect(dr.directorCommand("/x", { repo: "/r", port: 3096, host: "127.0.0.1", resume: ID })).toEndWith(`claude --plugin-dir "$AGENTNET_MOD" --disallowedTools AskUserQuestion --settings ${sq(launchSettings())} --resume '${ID}'`);
    expect(dr.directorCommand("/x", { repo: "/r", port: 3096, host: "127.0.0.1" })).not.toContain("--resume");
  });
  test("transcript path: every non-alphanumeric char becomes a dash", () => {
    expect(dr.transcriptSlug("/Users/a.b/my_proj")).toBe("-Users-a-b-my-proj");
    expect(dr.transcriptPath("/Users/you/projects/agentnet", ID, "/H")).toBe(`/H/.claude/projects/-Users-you-projects-agentnet/${ID}.jsonl`);
  });
  test("transcript found: resumed; missing or bad id: fresh with a reason", () => {
    const calls: string[][] = [];
    const r = dr.startDirector(dir, run(calls), all, () => false, { resume: ID, hasTranscript: () => true });
    expect(r).toMatchObject({ ok: true, resumed: true });
    expect(calls[0]!.at(calls[0]!.indexOf("sh") + 2)).toContain(`--resume '${ID}'`);
    const calls2: string[][] = [];
    const r2 = dr.startDirector(dir, run(calls2), all, () => false, { resume: ID, hasTranscript: () => false });
    expect(r2).toMatchObject({ ok: true, resumed: false }); expect(r2.why).toBeTruthy();
    expect(calls2[0]!.at(calls2[0]!.indexOf("sh") + 2)).not.toContain("--resume");
    const r3 = dr.startDirector(dir, run([]), all, () => false, { resume: "x'; rm -rf /", hasTranscript: () => true });
    expect(r3).toMatchObject({ resumed: false });
    expect(dr.startDirector(dir, run([]), all, () => false).resumed).toBeUndefined(); // no resume asked
  });
  test("GET carries last: session, dir, at", async () => {
    const d = await director();
    expect(d.last).toMatchObject({ session: "s1" });
    expect(typeof (d.last as { at: number }).at).toBe("number");
  });
});

describe("C: reset the director", () => {
  const { toLegacy, isPanelWrite } = require("./mount") as typeof import("./mount");
  test("route mapping and panel-write gate (root only)", () => {
    expect(toLegacy("/v1/panel/director/reset")).toBe("/api/v1/agent-director/reset");
    expect(isPanelWrite("POST", "/api/v1/agent-director/reset")).toBe(true);
    expect(isPanelWrite("GET", "/api/v1/agent-director/reset")).toBe(false);
  });
  test("root live: stops the tmux session, backs up, forgets root; other agents stay", async () => {
    rt.createAgent({ name: "worker-1", boss: "root", job: "w", by: "test" });
    const calls: string[] = [], lines: string[] = [];
    const r = await dr.resetDirector({
      pid: () => 41999, session: () => "agentnet-root", killSession: (s) => (calls.push("kill " + s), true), signal: () => calls.push("signal"), gone: async () => true,
      backup: (l) => lines.push(l),
      forget: () => { const a = rt.byName("root"); if (a) rt.retireAgent(a, "reset"); st.flush(); return st.forgetByName("root"); },
    });
    expect(r).toMatchObject({ ok: true, stopped: true });
    expect(calls).toEqual(["kill agentnet-root"]);
    expect(lines.length).toBe(1);
    expect(JSON.parse(lines[0]!).rows[0].name).toBe("root");
    const d = await director();
    expect(d.hadRoot).toBe(false); expect(d.root).toBe(false); expect(d.last).toBeNull();
    expect(st.all().some((a) => a.name === "worker-1")).toBe(true);
    expect(rt.byName("root")).toBeNull(); // the name is free for a new director
  });
  test("root gone already: nothing to stop, still forgotten and backed up", async () => {
    rt.createAgent({ name: "root", job: "director", by: "test" });
    const calls: string[] = [], lines: string[] = [];
    const r = await dr.resetDirector({
      pid: () => null, session: () => null, killSession: () => (calls.push("kill"), true), signal: () => calls.push("signal"), gone: async () => true,
      backup: (l) => lines.push(l), forget: () => { const a = rt.byName("root"); if (a) rt.retireAgent(a, "reset"); st.flush(); return st.forgetByName("root"); },
    });
    expect(r).toMatchObject({ ok: true, stopped: false });
    expect(calls).toEqual([]); expect(lines.length).toBe(1);
  });
  test("no tmux session: SIGTERM the pid; if it will not die, nothing is forgotten", async () => {
    const calls: string[] = [];
    const r = await dr.resetDirector({ pid: () => 41998, session: () => null, killSession: () => false, signal: (p) => calls.push("signal " + p), gone: async () => false, backup: () => calls.push("backup"), forget: () => (calls.push("forget"), []) });
    expect(r.ok).toBe(false); expect(calls).toEqual(["signal 41998"]);
  });
});

// Resume after a Mac restart opened a Terminal where nothing happened: on its own config dir the director's account env was
// prefixed onto `cd`, so claude ran on ~/.claude without the token (login screen) and wrote its transcript where Resume never looks.
describe("own config dir: claude gets the dir and the token, Resume finds the transcript", () => {
  const { spawnSync } = require("node:child_process") as typeof import("node:child_process");
  const { mkdirSync, writeFileSync, readFileSync, existsSync } = require("node:fs") as typeof import("node:fs");
  test("withConfigEnv: the command after cd still sees CLAUDE_CONFIG_DIR and the token", () => {
    const t = mkdtempSync(join(tmpdir(), "cfg-")), f = join(t, "oauth-token");
    writeFileSync(f, "tok-123", { mode: 0o600 });
    const cmd = dr.withConfigEnv(`cd ${dr.sq(t)} && printf '%s|%s' "$CLAUDE_CONFIG_DIR" "$CLAUDE_CODE_OAUTH_TOKEN"`, join(t, "claude"), "CLAUDE_CODE_OAUTH_TOKEN", f);
    expect(cmd).not.toContain("tok-123"); // the secret is read by the shell, never part of the command text
    const r = spawnSync("sh", ["-c", cmd], { encoding: "utf8", env: { PATH: "/usr/bin:/bin" } });
    expect(r.stdout).toBe(`${join(t, "claude")}|tok-123`);
  });
  test("ensureTranscript: own dir file wins; a ~/.claude-only file is copied into the own dir; none: false", () => {
    const home = mkdtempSync(join(tmpdir(), "h-")), own = mkdtempSync(join(tmpdir(), "own-")), dir = "/Users/you/proj", ID = "0f1e2d3c-1111-2222-3333-444455556666";
    expect(dr.ensureTranscript(dir, ID, own, home)).toBe(false);
    const legacy = join(home, ".claude", "projects", dr.transcriptSlug(dir), `${ID}.jsonl`);
    mkdirSync(join(legacy, ".."), { recursive: true }); writeFileSync(legacy, '{"type":"user"}\n');
    expect(dr.ensureTranscript(dir, ID, own, home)).toBe(true);
    const mine = join(own, "projects", dr.transcriptSlug(dir), `${ID}.jsonl`);
    expect(readFileSync(mine, "utf8")).toBe('{"type":"user"}\n');
    expect(existsSync(legacy)).toBe(true); // copy, the original stays
    expect(dr.ensureTranscript(dir, ID, null, home)).toBe(true); // no own dir: ~/.claude as before
    expect(dr.ensureTranscript(dir, "ffffffff-0000-0000-0000-000000000000", null, home)).toBe(false);
  });
});
