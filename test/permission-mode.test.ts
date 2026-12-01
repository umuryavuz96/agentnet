// permissionMode: carried from every spawn path to spawn-agent.sh, kept on the agent record; bypassPermissions needs a root token.
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fakeServer, json } from "./fake";
import { LOOP } from "./helpers";

const home = mkdtempSync(join(tmpdir(), "an-pm-"));
process.env.AGENTNET_HOME ??= home;
const ENV = ["AGENTNET_USAGE_FILE", "USAGE_GUARD_FILE", "USAGE_OVERRIDE_FILE"];
beforeAll(() => {
  writeFileSync(join(home, "usage.json"), JSON.stringify({ last: { fetchedAt: Date.now() / 1000, windows: [{ key: "five_hour", pct: 10, resetsAt: null, hours: 5 }] } }));
  process.env.AGENTNET_USAGE_FILE = join(home, "usage.json"); process.env.USAGE_GUARD_FILE = join(home, "none"); process.env.USAGE_OVERRIDE_FILE = join(home, "none2");
});
afterAll(() => { for (const k of ENV) delete process.env[k]; });
afterEach(() => { delete process.env.AGENTNET_LOOPBACK_ROOT; });

const { buildApp, makeFetch } = await import("../src/server");
const HOME = (await import("../src/core/config")).ROOT;
const store = await import("../src/net/store");
{ const { Database } = await import("bun:sqlite"); const { useDatabase } = await import("../src/core/db"); useDatabase(new Database(":memory:")); store._reset(); }
const f = makeFetch(buildApp());
const ROOT_T = readFileSync(join(HOME, "run/root.token"), "utf8").trim();
const req = (path: string, body?: unknown, token: string | null = ROOT_T) =>
  f(new Request(`http://x${path}`, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined }), LOOP);
const spawn = (b: Record<string, unknown>, token: string | null = ROOT_T) => req("/v1/admin/spawn", { job: "j", goal: "mode check done", ...b }, token);
const modeOf = async (name: string) => ((await (await req(`/v1/agent/agents/${name}`)).json()) as { agent: { permissionMode?: string | null } }).agent.permissionMode ?? null;
const exists = async (name: string) => (await req(`/v1/agent/agents/${name}`)).status === 200;
const tokenOf = async (r: Response) => readFileSync(((await r.json()) as { token_file: string }).token_file, "utf8").trim();
const lose = (id: string) => { store.emit({ agent: id, type: "AgentGone", data: { reason: "lost" }, source: "service", ts: Date.now() }); store.flush(); };

describe("spawn route", () => {
  test("a mode is answered, kept on the record and shown on the snapshot", async () => {
    const r = await spawn({ name: "pm-plan", permissionMode: "plan" });
    expect(r.status).toBe(201);
    expect(await r.json()).toMatchObject({ permissionMode: "plan" });
    expect(await modeOf("pm-plan")).toBe("plan");
  });
  test("missing (or null) mode stays unset", async () => {
    const r = await spawn({ name: "pm-none", permissionMode: null });
    expect(r.status).toBe(201);
    expect(await r.json()).toMatchObject({ permissionMode: null });
    expect(await modeOf("pm-none")).toBeNull();
  });
  test("every mode claude takes is accepted, anything else is 422 and creates no agent", async () => {
    for (const [i, m] of ["default", "acceptEdits", "plan", "auto", "bypassPermissions"].entries()) expect((await spawn({ name: `pm-ok-${i}`, permissionMode: m })).status).toBe(201);
    for (const [i, m] of ["bypass", "", "Plan", 1].entries()) {
      expect((await spawn({ name: `pm-bad-${i}`, permissionMode: m })).status).toBe(422);
      expect(await exists(`pm-bad-${i}`)).toBe(false);
    }
  });
  test("an agent token cannot start a bypass agent", async () => {
    const agent = await tokenOf(await spawn({ name: "pm-agent" }));
    const r = await spawn({ name: "pm-child", permissionMode: "bypassPermissions" }, agent);
    expect(r.status).toBe(403);
    expect(await exists("pm-child")).toBe(false);
  });
  test("the loopback fallback (no token, unknown token) cannot start a bypass agent; other modes still work", async () => {
    process.env.AGENTNET_LOOPBACK_ROOT = "on";
    for (const [i, t] of [null, "not-a-token"].entries()) {
      const r = await spawn({ name: `pm-loop-${i}`, permissionMode: "bypassPermissions" }, t);
      expect(r.status).toBe(403);
      expect(((await r.json()) as { detail: string }).detail).toContain("root token");
      expect(await exists(`pm-loop-${i}`)).toBe(false);
    }
    expect((await spawn({ name: "pm-loop-auto", permissionMode: "auto" }, null)).status).toBe(201);
  });
  test("the live root agent's own token may", async () => {
    const root = await tokenOf(await spawn({ name: "root", kind: "member" }));
    expect((await spawn({ name: "pm-by-root", permissionMode: "bypassPermissions" }, root)).status).toBe(201);
    expect(await modeOf("pm-by-root")).toBe("bypassPermissions");
  });
});

describe("respawn", () => {
  test("a lost agent started again keeps its mode; a new one after a despawn does not", async () => {
    await spawn({ name: "pm-re", permissionMode: "acceptEdits" });
    lose("pm-re#1");
    const r = await spawn({ name: "pm-re" });
    expect(await r.json()).toMatchObject({ agent: "pm-re#2", permissionMode: "acceptEdits" });
    expect((await req("/v1/admin/despawn", { agent: "pm-re" })).status).toBe(200);
    expect(await (await spawn({ name: "pm-re" })).json()).toMatchObject({ agent: "pm-re#3", permissionMode: null });
  });
  test("a mode given on the respawn wins over the kept one", async () => {
    await spawn({ name: "pm-re2", permissionMode: "bypassPermissions" });
    lose("pm-re2#1");
    expect(await (await spawn({ name: "pm-re2", permissionMode: "auto" })).json()).toMatchObject({ permissionMode: "auto" });
  });
  test("a kept bypass is not handed to a caller without a root token", async () => {
    await spawn({ name: "pm-re3", permissionMode: "bypassPermissions" });
    lose("pm-re3#1");
    process.env.AGENTNET_LOOPBACK_ROOT = "on";
    expect((await spawn({ name: "pm-re3" }, null)).status).toBe(403);
    expect(await modeOf("pm-re3")).toBe("bypassPermissions"); // the old row is untouched
  });
  test("a standing agent restarted after a server restart gets its mode back", async () => {
    const { importSeams, restartStanding, spawnArgs } = await import("../src/net/agent-import");
    await spawn({ name: "pm-stand", standing: true, permissionMode: "bypassPermissions", project: HOME });
    const real = { ...importSeams }, seen: Parameters<typeof importSeams.spawn>[0][] = [];
    importSeams.spawn = async (d) => { seen.push(d); return { ok: true }; };
    importSeams.hasSession = () => false;
    try { await restartStanding(); } finally { Object.assign(importSeams, real); }
    const def = seen.find((d) => d.name === "pm-stand")!;
    expect(def.permissionMode).toBe("bypassPermissions");
    const args = spawnArgs(def);
    expect(args.slice(args.indexOf("--permission-mode"), args.indexOf("--permission-mode") + 2)).toEqual(["--permission-mode", "bypassPermissions"]);
    expect(spawnArgs({ ...def, permissionMode: null })).not.toContain("--permission-mode");
  });
});

describe("plan-spawn", () => {
  test("echoes the mode, refuses an unknown one", async () => {
    const plan = async (m?: string) => req("/v1/admin/plan-spawn", { job: "j", ...(m ? { permissionMode: m } : {}) });
    expect(((await (await plan("auto")).json()) as { plan: { permissionMode: string | null } }).plan.permissionMode).toBe("auto");
    expect(((await (await plan()).json()) as { plan: { permissionMode: string | null } }).plan.permissionMode).toBeNull();
    expect((await plan("yolo")).status).toBe(422);
  });
});

describe("spawn-agent.sh", () => {
  const REPO = resolve(import.meta.dir, "..");
  const servers: { stop(): void }[] = [];
  afterAll(() => servers.forEach((s) => s.stop()));
  /** Runs `agentnet spawn --print-boot` against a fake service that answers `mode` as the agent's permission mode. */
  const boot = async (mode: string | null, args: string[] = []) => {
    const t = mkdtempSync(join(tmpdir(), "an-pm-sh-")), bin = join(t, "bin"); mkdirSync(bin);
    for (const n of ["tmux", "claude"]) { writeFileSync(join(bin, n), "#!/bin/sh\n"); chmodSync(join(bin, n), 0o755); }
    const s = fakeServer({ "POST /api/v1/agentnet/spawn": () => json({ token_file: join(t, "t-4.token"), agent: "t-4#1", state: "starting", permissionMode: mode }, 201) });
    servers.push(s);
    const env = { PATH: `${bin}:${process.env.PATH}`, HOME: t, AGENTNET_HOME: join(t, "data"), ARSENAL_DIR: t, TMPDIR: t, AGENTNET_URL: `${s.url}/api/v1/agentnet` };
    const p = Bun.spawn([process.execPath, "run", join(REPO, "src/cli.ts"), "spawn", "t-4", "--job", "j", "--print-boot", ...args], { env, cwd: REPO, stdout: "pipe", stderr: "pipe" });
    const [out, err, code] = [await new Response(p.stdout).text(), await new Response(p.stderr).text(), await p.exited];
    return { out, err, code, body: s.calls[0]!.body as Record<string, unknown> };
  };
  test("sends the mode to the service and starts claude with it", async () => {
    const r = await boot("plan", ["--permission-mode", "plan"]);
    expect(r.code).toBe(0);
    expect(r.body.permissionMode).toBe("plan");
    expect(r.out).toContain("--permission-mode plan");
  });
  test("without the flag, starts claude with the mode the service kept", async () => {
    const r = await boot("acceptEdits");
    expect(r.body.permissionMode).toBeNull();
    expect(r.out).toContain("--permission-mode acceptEdits");
  });
  test("no mode anywhere: claude starts as before", async () => {
    const r = await boot(null);
    expect(r.code).toBe(0);
    expect(r.out).not.toContain("--permission-mode");
  });
  test("a mode the service did not confirm never reaches claude", async () => {
    const r = await boot(null, ["--permission-mode", "bypassPermissions"]);
    expect(r.code).toBe(1);
    expect(r.out).not.toContain("--permission-mode");
    expect(r.err).toContain("did not confirm");
  });
  test("agentnet plan-spawn --permission-mode sends permissionMode", async () => {
    const s = fakeServer({ "POST /api/v1/agentnet/plan-spawn": () => json({ plan: {} }) });
    servers.push(s);
    const p = Bun.spawn([process.execPath, "run", join(REPO, "src/cli.ts"), "plan-spawn", "--job", "j", "--permission-mode", "auto"], { env: { PATH: process.env.PATH!, HOME: home, AGENTNET_HOME: home, AGENTNET_URL: `${s.url}/api/v1/agentnet` }, cwd: REPO, stdout: "pipe", stderr: "pipe" });
    expect(await p.exited).toBe(0);
    expect(s.calls[0]!.body).toEqual({ job: "j", permissionMode: "auto" });
  });
});
