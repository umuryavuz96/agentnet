import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LAN, LOOP, rootToken } from "../../test/helpers";
import type { SetupDeps } from "./setup";

// before any import that reads the config: this test writes agent token files, so it never runs on a real data home
process.env.AGENTNET_HOME = mkdtempSync(join(tmpdir(), "an-setup-home-"));
const { useDatabase } = await import("../core/db");
const st = await import("./store");
const rt = await import("./routes");
const si = await import("../runtime/signin");
const { clearLaunch } = await import("./launch");
const { BREW_INSTALL, CLAUDE_INSTALL, ROW_IDS, installEnv, resetSetup, setupSeams, widenPath } = await import("./setup");
const { isPanelWrite, toLegacy } = await import("./mount");
const { buildApp, makeFetch } = await import("../server");
const { createSession, SESSION_COOKIE } = await import("../core/auth");

/** A machine the test owns: nothing here ever starts a real program. */
function machine(o: { platform?: string; have?: Record<string, string>; devTools?: boolean; signedIn?: boolean | null } = {}) {
  const have: Record<string, string> = { ...o.have };
  const m = {
    have, devTools: o.devTools ?? false, signedIn: o.signedIn ?? false as boolean | null,
    runs: [] as { argv: string[]; out: (t: string) => void; end: (code: number) => Promise<void>; killed: boolean }[], opened: [] as string[], terminalOk: true,
    deps: null as unknown as SetupDeps,
  };
  m.deps = {
    platform: o.platform ?? "darwin",
    which: (b) => have[b] ?? null,
    hasDevTools: async () => m.devTools,
    run: (argv, onData) => {
      let done!: (n: number) => void;
      const exited = new Promise<number>((r) => { done = r; });
      const run = { argv, out: onData, killed: false, end: async (code: number) => { done(code); await Bun.sleep(5); } };
      m.runs.push(run);
      return { exited, kill: () => { run.killed = true; done(143); } };
    },
    openTerminal: async (f) => { m.opened.push(f); return m.terminalOk; },
    signIn: async () => ({ signedIn: m.signedIn, authMethod: null, loginExpiresAt: null, error: m.signedIn ? null : si.NOT_SIGNED_IN }),
    dir: mkdtempSync(join(tmpdir(), "an-setup-")),
  };
  setupSeams.deps = m.deps;
  return m;
}
const real = setupSeams.deps;
const app = buildApp();
const token = await rootToken();
const auth = { authorization: `Bearer ${token}` };
const get = async (env: unknown = LOOP, headers: Record<string, string> = auth) => app.request("/api/v1/agent-setup", { headers }, env as never);
const post = async (body: unknown, env: unknown = LOOP, headers: Record<string, string> = auth) =>
  app.request("/api/v1/agent-setup/install", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) }, env as never);
type View = { platform: string; firstRun: boolean; ready: boolean; busy: string | null; rows: { id: string; state: string; action: string; command: string; output: string[]; error?: string; note?: string }[] };
const view = async (): Promise<View> => (await get()).json() as Promise<View>;
const row = async (id: string) => (await view()).rows.find((r) => r.id === id)!;

const PY = { python3: "/opt/homebrew/bin/python3" };
const BASE = { ...PY, brew: "/opt/homebrew/bin/brew" };

beforeEach(() => { useDatabase(new Database(":memory:")); st._reset(); clearLaunch(); si._resetSignIn(); resetSetup(); });
afterAll(() => { resetSetup(); setupSeams.deps = real; });

describe("only the owner, only from this machine", () => {
  test("no credential: 401", async () => {
    const m = machine({ have: BASE });
    expect((await get(LOOP, {})).status).toBe(401);
    expect((await post({ id: "tmux" }, LOOP, {})).status).toBe(401);
    expect(m.runs).toEqual([]);
  });
  test("the root token from another machine, through a proxy or with no known peer: the read says not here, the write is 403", async () => {
    const m = machine({ have: BASE });
    for (const [env, h] of [[LAN, auth], [LOOP, { ...auth, "x-forwarded-for": "10.0.0.9" }], [null, auth]] as const) {
      // a page that opens on another machine asks on every load: that is an answer (200), never a 403 in the console
      const res = await get(env, h);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ available: false });
      expect((await post({ id: "tmux" }, env, h)).status).toBe(403);
    }
    expect(m.runs).toEqual([]);
  });
  test("a trusted proxy does not count as this machine here", async () => {
    const m = machine({ have: BASE });
    process.env.AGENTNET_TRUST_PROXY = "private";
    try { expect((await post({ id: "tmux" }, LOOP, { ...auth, "x-forwarded-for": "192.168.1.20" })).status).toBe(403); }
    finally { delete process.env.AGENTNET_TRUST_PROXY; }
    expect(m.runs).toEqual([]);
  });
  test("an agent's token reads nothing and runs nothing", async () => {
    const m = machine({ have: BASE });
    const a = rt.createAgent({ name: "builder", job: "build", by: "test" });
    const t = readFileSync(a.tokenFile, "utf8").trim();
    expect((await get(LOOP, { authorization: `Bearer ${t}` })).status).toBe(403);
    expect((await post({ id: "tmux" }, LOOP, { authorization: `Bearer ${t}` })).status).toBe(403);
    expect(m.runs).toEqual([]);
  });
  test("a signed-in browser: reads, and writes only from the same origin", async () => {
    const m = machine({ have: BASE });
    const cookie = `${SESSION_COOKIE}=${createSession("test")}`;
    expect((await get(LOOP, { cookie })).status).toBe(200);
    expect((await post({ id: "tmux" }, LOOP, { cookie, origin: "http://evil.example", host: "127.0.0.1" })).status).toBe(403);
    expect(m.runs).toEqual([]);
    expect((await post({ id: "tmux" }, LOOP, { cookie, "sec-fetch-site": "same-origin" })).status).toBe(200);
    expect(m.runs.length).toBe(1);
  });
  test("v1 paths and the write gate", async () => {
    expect(toLegacy("/v1/panel/setup")).toBe("/api/v1/agent-setup");
    expect(toLegacy("/v1/panel/setup/install")).toBe("/api/v1/agent-setup/install");
    expect(toLegacy("/v1/panel/setup/install/x")).toBeNull();
    expect(isPanelWrite("POST", "/api/v1/agent-setup/install")).toBe(true);
    machine({ have: BASE });
    const res = await makeFetch(app)(new Request("http://127.0.0.1/v1/panel/setup", { headers: auth }), LOOP);
    expect(res.status).toBe(200);
  });
});

describe("allowlist: a row id and nothing else", () => {
  test("any other id is 400 and starts nothing", async () => {
    const m = machine({ have: BASE });
    for (const body of [{ id: "tmux; rm -rf /" }, { id: "bun" }, { id: "__proto__" }, { id: "TMUX" }, { id: ["tmux"] }, { id: 1 }, {}, { command: "id" }, "not json", null]) {
      expect((await post(body)).status).toBe(400);
    }
    expect([m.runs, m.opened]).toEqual([[], []]);
  });
  test("extra fields change nothing: each row has one fixed command", async () => {
    const m = machine({ have: BASE });
    expect((await post({ id: "tmux", command: "rm -rf /", args: ["--evil"] })).status).toBe(200);
    expect(m.runs[0]!.argv).toEqual(["/opt/homebrew/bin/brew", "install", "tmux"]);
    resetSetup();
    m.have.tmux = "/opt/homebrew/bin/tmux";
    expect((await post({ id: "claude" })).status).toBe(200);
    expect(m.runs[1]!.argv).toEqual(["/bin/bash", "-c", `set -o pipefail; ${CLAUDE_INSTALL}`]);
    expect(CLAUDE_INSTALL).toBe("curl -fsSL https://claude.ai/install.sh | bash");
    resetSetup();
    const n = machine({});
    expect((await post({ id: "clt" })).status).toBe(200);
    expect(n.runs[0]!.argv).toEqual(["/usr/bin/xcode-select", "--install"]);
  });
  test("the installers get no secrets from the server's environment", () => {
    const e = installEnv({ PATH: "/bin", HOME: "/h", AGENTNET_ROOT_TOKEN: "t", ["ANTHROPIC_API" + "_KEY"]: "k", MY_SECRET: "s", DB_PASSWORD: "p", SSH_KEY: "k" });
    expect(e).toEqual({ PATH: "/bin", HOME: "/h", NONINTERACTIVE: "1" });
  });
  test("install folders are added to PATH once", () => {
    const env = { PATH: "/usr/bin:/opt/homebrew/bin" };
    widenPath(env, ["/opt/homebrew/bin", "/h/.local/bin"]); widenPath(env, ["/opt/homebrew/bin", "/h/.local/bin"]);
    expect(env.PATH).toBe("/usr/bin:/opt/homebrew/bin:/h/.local/bin");
  });
});

describe("checks", () => {
  test("a fresh Mac: every row, in order, and reading starts nothing", async () => {
    const m = machine({ have: { python3: "/usr/bin/python3" } }); // the macOS stub alone does not count
    const v = await view();
    expect(v.rows.map((r) => [r.id, r.state, r.action])).toEqual([["clt", "missing", "install"], ["brew", "missing", "terminal"], ["tmux", "missing", "install"], ["claude", "missing", "install"], ["signin", "missing", "terminal"]]);
    expect(v.rows.map((r) => r.id)).toEqual([...ROW_IDS]);
    expect(v.rows[1]!.command).toBe(BREW_INSTALL);
    expect([v.ready, v.firstRun, v.busy]).toEqual([false, true, null]);
    expect([m.runs, m.opened]).toEqual([[], []]);
  });
  test("developer tools turn the stub python3 into a done row", async () => {
    machine({ have: { python3: "/usr/bin/python3" }, devTools: true });
    expect((await row("clt")).state).toBe("done");
  });
  test("Homebrew is listed only when tmux and Homebrew are both missing", async () => {
    machine({ have: { ...PY, tmux: "/x/tmux" } });
    expect((await view()).rows.map((r) => r.id)).toEqual(["clt", "tmux", "claude", "signin"]);
    machine({ have: BASE });
    expect((await view()).rows.map((r) => r.id)).toEqual(["clt", "tmux", "claude", "signin"]);
  });
  test("all there and signed in: ready", async () => {
    machine({ have: { ...BASE, tmux: "/x/tmux", claude: "/x/claude" }, signedIn: true });
    const v = await view();
    expect(v.rows.every((r) => r.state === "done")).toBe(true);
    expect(v.ready).toBe(true);
  });
  test("Claude Code there but not signed in: the last row is missing", async () => {
    machine({ have: { ...BASE, tmux: "/x/tmux", claude: "/x/claude" } });
    const v = await view();
    expect(v.rows.map((r) => r.state)).toEqual(["done", "done", "done", "missing"]);
    expect(v.ready).toBe(false);
  });
  test("Linux: no installers but Claude Code, commands to run by hand", async () => {
    const m = machine({ platform: "linux" });
    expect((await view()).rows.map((r) => [r.id, r.action])).toEqual([["clt", "manual"], ["tmux", "manual"], ["claude", "install"], ["signin", "manual"]]);
    const r = await post({ id: "clt" });
    expect(r.status).toBe(422);
    expect(JSON.stringify(await r.json())).toContain("sudo apt install python3");
    expect(m.runs).toEqual([]);
  });
  test("first run ends once a director has connected", async () => {
    machine({ have: BASE });
    expect((await view()).firstRun).toBe(true);
    const a = rt.createAgent({ name: "root", job: "director", by: "test" });
    st.emit({ agent: a.id, type: "AgentConnected", data: { session: "s", pid: 4242 }, source: "service" });
    st.emit({ agent: a.id, type: "AgentGone", data: { reason: "exit" }, source: "service" }); st.flush();
    expect((await view()).firstRun).toBe(false);
  });
});

describe("installs", () => {
  test("rows go in order; a done or unneeded row is refused", async () => {
    const m = machine({ have: PY });
    expect((await post({ id: "tmux" })).status).toBe(409); // Homebrew first
    expect((await post({ id: "claude" })).status).toBe(409);
    expect((await post({ id: "clt" })).status).toBe(409); // done already
    m.have.brew = "/x/brew";
    expect((await post({ id: "brew" })).status).toBe(409);
    expect(m.runs).toEqual([]);
  });
  test("output shows while it runs, one at a time, and the row turns done", async () => {
    const m = machine({ have: BASE });
    expect((await post({ id: "tmux" })).status).toBe(200);
    expect((await post({ id: "tmux" })).status).toBe(409);
    m.runs[0]!.out("==> Fetching tmux\n##  10%\r####  60%\r");
    m.runs[0]!.out("==> Pour");
    const r = await row("tmux");
    expect(r.state).toBe("installing");
    expect(r.output).toEqual(["==> Fetching tmux", "##  10%", "####  60%", "==> Pour"]);
    expect((await view()).busy).toBe("tmux");
    m.have.tmux = "/opt/homebrew/bin/tmux";
    await m.runs[0]!.end(0);
    expect((await row("tmux")).state).toBe("done");
    expect((await view()).busy).toBeNull();
    expect(m.runs.length).toBe(1);
  });
  test("two requests at once start one install", async () => {
    const m = machine({ have: BASE });
    const [a, b] = await Promise.all([post({ id: "tmux" }), post({ id: "tmux" })]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(m.runs.length).toBe(1);
  });
  test("a failed install keeps its last lines and can be retried", async () => {
    const m = machine({ have: BASE });
    await post({ id: "tmux" });
    m.runs[0]!.out(Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n") + "\nError: No space left on device\n");
    await m.runs[0]!.end(1);
    const r = await row("tmux");
    expect(r.state).toBe("failed");
    expect(r.error).toContain("exit code 1");
    expect(r.output.length).toBe(8);
    expect(r.output.at(-1)).toBe("Error: No space left on device");
    expect((await post({ id: "tmux" })).status).toBe(200);
    expect((await row("tmux")).output).toEqual([]);
    expect(m.runs.length).toBe(2);
  });
  test("exit 0 with the program still missing is a failure", async () => {
    const m = machine({ have: BASE });
    await post({ id: "tmux" });
    await m.runs[0]!.end(0);
    expect((await row("tmux")).error).toContain("still not found");
  });
  test("Command Line Tools: the command opens the macOS dialog, the row waits and may be opened again", async () => {
    const m = machine({});
    await post({ id: "clt" });
    await m.runs[0]!.end(0);
    const r = await row("clt");
    expect(r.state).toBe("installing");
    expect(r.note).toContain("macOS");
    expect((await post({ id: "clt" })).status).toBe(200);
    m.devTools = true;
    expect((await row("clt")).state).toBe("done");
  });
  test("Homebrew runs in Terminal: a fixed script, its log in the row, its exit code ends it", async () => {
    const m = machine({ have: PY });
    expect((await post({ id: "brew" })).status).toBe(200);
    expect(m.opened).toEqual([join(m.deps.dir, "brew.command")]);
    const script = readFileSync(m.opened[0]!, "utf8");
    expect(script).toContain('script="$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"');
    expect(Bun.spawnSync(["bash", "-n", m.opened[0]!]).exitCode).toBe(0);
    expect((await post({ id: "brew" })).status).toBe(409); // still running
    writeFileSync(join(m.deps.dir, "brew.log"), "==> Checking for sudo access\n");
    expect((await row("brew")).output).toEqual(["==> Checking for sudo access"]);
    writeFileSync(join(m.deps.dir, "brew.exit"), "1\n");
    expect((await row("brew")).state).toBe("failed");
    expect((await post({ id: "brew" })).status).toBe(200); // retry clears the old exit code
    expect((await row("brew")).state).toBe("installing");
    m.have.brew = "/opt/homebrew/bin/brew";
    const v = await view();
    expect(v.rows.find((r) => r.id === "brew")!.state).toBe("done"); // stays listed after it was installed here
  });
  test("sign-in opens Terminal on claude and turns green by itself", async () => {
    const m = machine({ have: { ...BASE, tmux: "/x/tmux", claude: "/Users/a b/.local/bin/claude" } });
    expect((await post({ id: "signin" })).status).toBe(200);
    expect(readFileSync(m.opened[0]!, "utf8")).toContain("exec '/Users/a b/.local/bin/claude'\n");
    expect((await row("signin")).state).toBe("installing");
    m.signedIn = true;
    await Bun.sleep(3_050); // the sign-in is asked again at most every 3 s
    expect((await row("signin")).state).toBe("done");
  }, 10_000);
  test("Terminal that does not open is a failure with the way out", async () => {
    const m = machine({ have: PY });
    m.terminalOk = false;
    expect((await post({ id: "brew" })).status).toBe(500);
    expect((await row("brew")).error).toContain("Terminal did not open");
  });
});
