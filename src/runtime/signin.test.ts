// Sign-in state from `claude auth status` (ACCOUNT-STATES-2026-11-29, gaps G1 to G3). A stub `claude` on a scratch PATH
// answers; the real Claude Code, its login and the Keychain are never touched.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-signin-"));
delete process.env.TMUX;
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase } = await import("../core/db");
const { tracing } = await import("../core/http");
type Env = import("../core/http").Env;
const si = await import("./signin");
const st = await import("../net/store");
const rt = await import("../net/routes");
const dr = await import("../net/director");
const { clearLaunch, markLaunch } = await import("../net/launch");

/** A folder holding a stub `claude` that prints `out` and exits with `code`. */
function stub(out: string, code: number): string {
  const d = mkdtempSync(join(tmpdir(), "stub-claude-")), f = join(d, "claude");
  writeFileSync(f, `#!/bin/sh\n[ "$1 $2" = "auth status" ] || exit 64\ncat <<'EOF'\n${out}\nEOF\nexit ${code}\n`);
  chmodSync(f, 0o755);
  return d;
}
const IN = stub('{"loggedIn": true, "authMethod": "claude.ai", "loginExpiresAt": null, "email": "a@b.c"}', 0);
const OUT = stub('{"loggedIn": false, "authMethod": "none"}', 1);
const env = (dir: string) => ({ PATH: `${dir}:/usr/bin:/bin` });

describe("checkSignIn runs claude auth status", () => {
  test("signed in: the four fields, nothing else from the answer", async () => {
    const r = await si.checkSignIn("claude auth status", { env: env(IN) });
    expect(r).toEqual({ signedIn: true, authMethod: "claude.ai", loginExpiresAt: null, error: null });
  });
  test("not signed in: exit 1 with loggedIn false", async () => {
    const r = await si.checkSignIn("claude auth status", { env: env(OUT) });
    expect(r).toEqual({ signedIn: false, authMethod: "none", loginExpiresAt: null, error: si.NOT_SIGNED_IN });
  });
  test("claude missing: unknown, with the reason", async () => {
    const empty = mkdtempSync(join(tmpdir(), "no-claude-"));
    const r = await si.checkSignIn("claude auth status", { env: { PATH: `${empty}:/usr/bin:/bin` } });
    expect(r.signedIn).toBeNull();
    expect(r.error).toBe("Claude Code (claude) is not installed.");
  });
  test("a claude that cannot answer (old version) is unknown, never 'not signed in'", async () => {
    const r = await si.checkSignIn("claude auth status", { env: env(stub("error: unknown command 'auth'", 1)) });
    expect(r.signedIn).toBeNull();
    expect(r.error).toContain("Could not check");
    expect(r.error).not.toContain("unknown command");
  });
  test("a claude that hangs is killed and counts as unknown", async () => {
    const d = mkdtempSync(join(tmpdir(), "slow-claude-")), f = join(d, "claude");
    writeFileSync(f, "#!/bin/sh\nexec sleep 20\n"); chmodSync(f, 0o755);
    const r = await si.checkSignIn("claude auth status", { env: env(d), timeoutMs: 300 });
    expect(r.signedIn).toBeNull();
  });
  test("an expired login is not signed in (seconds, ms or a date string)", () => {
    const now = Date.parse("2026-11-29T00:00:00Z"), past = "2026-11-28T00:00:00Z", later = "2026-12-28T00:00:00Z";
    for (const v of [JSON.stringify(past), String(Date.parse(past)), String(Date.parse(past) / 1000)]) {
      const r = si.parseAuthStatus(`{"loggedIn": true, "authMethod": "claude.ai", "loginExpiresAt": ${v}}`, now);
      expect(r).toEqual({ signedIn: false, authMethod: "claude.ai", loginExpiresAt: Date.parse(past), error: si.EXPIRED });
    }
    expect(si.parseAuthStatus(`{"loggedIn": true, "loginExpiresAt": "${later}"}`, now)).toMatchObject({ signedIn: true, loginExpiresAt: Date.parse(later), error: null });
  });
});

describe("the command asks about the director's config folder", () => {
  test("default folder: plain command", () => expect(dr.authCommand(null)).toBe("claude auth status"));
  test("own config dir: the dir and the secret file are passed through the shell, the secret never read", async () => {
    const t = mkdtempSync(join(tmpdir(), "own-auth-")), f = join(t, "oauth-token");
    writeFileSync(f, "tok-secret", { mode: 0o600 });
    const cmd = dr.authCommand({ dir: join(t, "claude"), env: "CLAUDE_CODE_OAUTH_TOKEN", read: `cat ${dr.sq(f)}` });
    expect(cmd).not.toContain("tok-secret");
    const seen = stub('{"loggedIn": true}', 0);
    writeFileSync(join(seen, "claude"), `#!/bin/sh\nprintf '{"loggedIn": true, "authMethod": "%s|%s"}' "$CLAUDE_CONFIG_DIR" "\${CLAUDE_CODE_OAUTH_TOKEN:+set}"\n`);
    expect((await si.checkSignIn(cmd, { env: env(seen) })).authMethod).toBe(`${join(t, "claude")}|set`);
  });
});

describe("director: no start while not signed in, and a failed launch is not present", () => {
  const all = { bun: true, claude: true, tmux: true, python3: true };
  const folder = mkdtempSync(join(tmpdir(), "dir-"));
  const app = new Hono<Env>(); app.use("*", tracing);
  const api = new Hono<Env>(); rt.agentnetRoutes(api); dr.directorRoutes(api); app.route("/api/v1", api);
  let path: string | undefined;
  const get = async (q = "") => (await (await app.request(`/api/v1/agent-director${q}`)).json()) as Record<string, any>;
  const useStub = (d: string) => { process.env.PATH = `${d}:/usr/bin:/bin`; };
  beforeAll(() => { path = process.env.PATH; });
  beforeEach(() => { useDatabase(new Database(":memory:")); st._reset(); clearLaunch(); si._resetSignIn(); delete process.env.AGENTNET_AUTH_CHECK; });
  afterAll(() => { process.env.PATH = path; process.env.AGENTNET_AUTH_CHECK = "0"; si._resetSignIn(); clearLaunch(); });

  test("startDirector refuses, runs no tmux, and the launch view carries the reason", async () => {
    useStub(OUT);
    await dr.refreshDirectorAuth();
    const calls: string[] = [];
    const r = dr.startDirector(folder, (c) => (calls.push(c), { status: 0 }), all, () => false);
    expect(r).toMatchObject({ ok: false, code: "not-signed-in", detail: si.NOT_SIGNED_IN });
    expect(calls).toEqual([]);
    expect((await get()).launch).toMatchObject({ state: "failed", error: si.NOT_SIGNED_IN });
  });
  test("unknown state (no check yet) does not block a start", () => {
    expect(dr.startDirector(folder, () => ({ status: 0 }), all, () => false).ok).toBe(true);
  });
  test("GET carries auth; ?check=1 asks claude again", async () => {
    useStub(OUT);
    expect((await get("?check=1")).auth).toEqual({ signedIn: false, authMethod: "none", loginExpiresAt: null, error: si.NOT_SIGNED_IN });
    useStub(IN);
    expect((await get()).auth.signedIn).toBe(false); // cached
    expect((await get("?check=1")).auth).toMatchObject({ signedIn: true, authMethod: "claude.ai" });
  });
  test("POST start asks claude first: 422 not-signed-in", async () => {
    useStub(OUT);
    const r = await app.request("/api/v1/agent-director/start", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ dir: folder }) });
    expect(r.status).toBe(422);
    expect(JSON.stringify(await r.json())).toContain("not signed in");
  });
  test("once signed in, the old 'not signed in' launch error asks for a Retry instead", async () => {
    useStub(OUT);
    await app.request("/api/v1/agent-director/start", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ dir: folder }) });
    useStub(IN);
    expect((await get("?check=1")).launch).toMatchObject({ state: "failed", error: si.SIGNED_IN_NOW });
  });
  test("a root that is only starting with a failed launch is not present", async () => {
    rt.createAgent({ name: "root", job: "director", by: "test" });
    expect((await get()).root).toBe(true); // joining, no failure known
    markLaunch(dr.SESSION, Date.now() + 1000, "Claude Code is not signed in.");
    const d = await get();
    expect(d.root).toBe(false);
    expect(d.hadRoot).toBe(false); // it never said hello: nothing to resume
    expect(dr.hasRoot()).toBe(false);
  });
  test("a director that ran and exited is 'not running', not a failed launch", async () => {
    const a = rt.createAgent({ name: "root", job: "director", by: "test" });
    markLaunch("an-signin-no-such-session", Date.now() - 60_000);
    st.emit({ agent: a.id, type: "AgentConnected", data: { session: "s", pid: 4242 }, source: "service" });
    st.emit({ agent: a.id, type: "AgentGone", data: { reason: "exit" }, source: "service" }); st.flush();
    expect((await get()).launch.state).toBe("idle");
  });
  test("a root that said hello stays present whatever the launch says", async () => {
    const a = rt.createAgent({ name: "root", job: "director", by: "test" });
    st.emit({ agent: a.id, type: "AgentConnected", data: { session: "s", pid: 4242 }, source: "service" }); st.flush();
    markLaunch(dr.SESSION, Date.now() + 1000, "old failure");
    const d = await get();
    expect(d.root).toBe(true); expect(d.hadRoot).toBe(true);
  });
});

describe("auth status names the plan", () => {
  test("subscriptionType and planTier become the plan name; without them there is no plan field", () => {
    expect(si.parseAuthStatus('{"loggedIn": true, "subscriptionType": "max", "planTier": "max_20x", "email": "x@example.com"}')).toEqual({ signedIn: true, authMethod: null, loginExpiresAt: null, error: null, plan: "Ultra" });
    expect(si.parseAuthStatus('{"loggedIn": true, "subscriptionType": "pro"}').plan).toBe("Pro");
    expect("plan" in si.parseAuthStatus('{"loggedIn": true}')).toBe(false);
  });
});

describe("the watch re-checks often until signed in, then slowly", () => {
  test("signed in: no new check before the slow interval; after it a sign-out is seen", async () => {
    si._resetSignIn();
    let runs = 0;
    const run = async () => ({ signedIn: ++runs === 1, authMethod: null, loginExpiresAt: null, error: null });
    const stop = si.startSignInWatch(run, 10, 80);
    await Bun.sleep(40); expect([runs, si.lastSignIn()?.signedIn]).toEqual([1, true]);
    await Bun.sleep(120); stop();
    expect(si.lastSignIn()?.signedIn).toBe(false);
    si._resetSignIn();
  });
  test("every tick until signed in, then quiet", async () => {
    si._resetSignIn();
    const answers = [false, false, true, true]; let runs = 0;
    const run = async () => ({ signedIn: answers[Math.min(runs++, 3)]!, authMethod: null, loginExpiresAt: null, error: null });
    const stop = si.startSignInWatch(run, 10);
    await Bun.sleep(150); stop();
    expect(runs).toBe(3);
    si._resetSignIn();
  });
});
