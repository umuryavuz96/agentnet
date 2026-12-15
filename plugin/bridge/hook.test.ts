import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runHook, TABLES } from "./hook";

type Call = { method: string; path: string; body: any };
const fx = (p: string, ev: string) => JSON.parse(readFileSync(join(import.meta.dir, "..", "..", "test", "fixtures", "hooks", p, `${ev}.json`), "utf8"));
/** A fake service: records every call; `gate` is the answer to GET /gate (null = service down). */
function world(gate: any = { allow: true }) {
  const seen = new Set<string>();
  const calls: Call[] = [];
  const fetch = (async (url: string, init: any = {}) => {
    const path = new URL(url).pathname.replace("/api/v1/agentnet", "");
    calls.push({ method: init.method ?? "GET", path, body: init.body ? JSON.parse(init.body) : undefined });
    if (path === "/gate") { if (gate === null) throw new Error("down"); return new Response(JSON.stringify(gate)); }
    return new Response("{}");
  }) as unknown as typeof globalThis.fetch;
  return { calls, deps: { fetch, url: "http://127.0.0.1:1/api/v1/agentnet", token: "tok", ppid: 4242, once: (k: string) => !seen.has(k) && !!seen.add(k) } };
}
const events = (calls: Call[]) => calls.filter((c) => c.path === "/events").flatMap((c) => c.body.events);

const CASES: { p: "codex" | "gemini"; ev: string; calls: string[]; types: string[] }[] = [
  { p: "codex", ev: "SessionStart", calls: ["POST /hello"], types: [] },
  { p: "codex", ev: "UserPromptSubmit", calls: ["POST /events", "GET /poll"], types: ["TurnStarted"] },
  { p: "codex", ev: "PreToolUse", calls: ["GET /gate", "POST /events"], types: ["ToolStarted"] },
  { p: "codex", ev: "PostToolUse", calls: ["POST /events", "GET /poll"], types: ["ToolFinished"] },
  { p: "codex", ev: "Stop", calls: ["POST /events", "GET /poll"], types: ["TurnEnded"] },
  { p: "codex", ev: "Interrupt", calls: ["POST /events"], types: ["TurnEnded"] },
  { p: "gemini", ev: "SessionStart", calls: ["POST /hello"], types: [] },
  { p: "gemini", ev: "BeforeAgent", calls: ["POST /events", "GET /poll"], types: ["TurnStarted"] },
  { p: "gemini", ev: "BeforeTool", calls: ["GET /gate", "POST /events"], types: ["ToolStarted"] },
  { p: "gemini", ev: "AfterTool", calls: ["POST /events", "GET /poll"], types: ["ToolFinished"] },
  { p: "gemini", ev: "AfterAgent", calls: ["POST /events", "GET /poll"], types: ["TurnEnded"] },
  { p: "gemini", ev: "Notification", calls: ["POST /events"], types: ["AwaitingInput"] },
  { p: "gemini", ev: "SessionEnd", calls: ["POST /bye"], types: [] },
];

describe("hook mapping table (real S0b payloads)", () => {
  for (const c of CASES) {
    test(`${c.p} ${c.ev}`, async () => {
      const w = world();
      const ev = c.p === "gemini" && c.ev === "BeforeTool" ? { ...fx(c.p, c.ev), tool_name: "web_fetch" } : fx(c.p, c.ev); // a tool the owner is not asked about
      const r = await runHook(c.p, ev, w.deps);
      expect(w.calls.map((x) => `${x.method} ${x.path}`)).toEqual(c.calls);
      expect(events(w.calls).map((e) => e.type)).toEqual(c.types);
      for (const e of events(w.calls)) expect(typeof e.dedup).toBe("string");
      expect(r.out === "" || r.out === "{}").toBe(true); // nothing to say when the gate allows
      expect(r.exit).toBe(0);
    });
  }

  test("hello carries session, parent pid, model, cwd, client and caps", async () => {
    const w = world();
    await runHook("codex", fx("codex", "SessionStart"), w.deps);
    const b = w.calls[0]!.body;
    expect(b).toMatchObject({ session: fx("codex", "SessionStart").session_id, pid: 4242, model: "gpt-6-luna", client: "codex", cwd: "/work/demo/work-codex" });
    expect(Array.isArray(b.caps)).toBe(true);
    const g = world();
    await runHook("gemini", fx("gemini", "SessionStart"), g.deps);
    expect(g.calls[0]!.body).toMatchObject({ client: "gemini", pid: 4242 });
    expect("model" in g.calls[0]!.body).toBe(false); // Gemini sends no model
  });

  test("codex turn id and tool use id are the dedup keys", async () => {
    const w = world(), up = fx("codex", "UserPromptSubmit"), pre = fx("codex", "PreToolUse");
    await runHook("codex", up, w.deps);
    await runHook("codex", pre, w.deps);
    const [t, s] = events(w.calls);
    expect(t.dedup).toBe(`turn:${up.session_id}:${up.turn_id}:start`);
    expect(t.data.turn).toBe(up.turn_id);
    expect(s.data).toMatchObject({ tool: "Bash", tool_use_id: pre.tool_use_id });
    expect(s.dedup).toBe(`pre:${pre.session_id}:${pre.tool_use_id}`);
  });

  test("gemini has no turn id: dedup on session and timestamp; ended has usage null", async () => {
    const w = world(), a = fx("gemini", "BeforeAgent"), e = fx("gemini", "AfterAgent");
    await runHook("gemini", a, w.deps);
    await runHook("gemini", e, w.deps);
    const [t, end] = events(w.calls);
    expect(t.dedup).toBe(`turn:${a.session_id}:${a.timestamp}:start`);
    expect(end.type).toBe("TurnEnded");
    expect(end.data.usage).toBeNull();
    expect(end.dedup).toBe(`turn:${e.session_id}:${e.timestamp}:end`);
  });

  test("gemini permission notification only counts for ToolPermission", async () => {
    const w = world(), n = { ...fx("gemini", "Notification"), notification_type: "Other" };
    await runHook("gemini", n, w.deps);
    expect(w.calls).toEqual([]);
  });

  test("an unknown event does nothing and prints nothing", async () => {
    const w = world();
    const r = await runHook("codex", { hook_event_name: "Whatever", session_id: "s" }, w.deps);
    expect(w.calls).toEqual([]);
    expect(r).toEqual({ out: "", exit: 0 });
  });

  test("agentnet's own tools skip the gate (both name styles)", async () => {
    const c = world({ allow: false, reason: "plan first" });
    const pre = { ...fx("codex", "PreToolUse"), tool_name: "mcp__agentnet__plan_set" };
    expect((await runHook("codex", pre, c.deps)).out).toBe("");
    expect(c.calls.map((x) => x.path)).toEqual(["/events"]);
    const g = world({ allow: false, reason: "plan first" });
    const bt = { ...fx("gemini", "BeforeTool"), tool_name: "mcp_agentnet_plan_set" };
    expect((await runHook("gemini", bt, g.deps)).out).toBe("");
  });

  test("gemini read tools skip the gate so the brief can be read", async () => {
    const g = world({ allow: false, reason: "plan first" });
    const bt = { ...fx("gemini", "BeforeTool"), tool_name: "read_file" };
    expect((await runHook("gemini", bt, g.deps)).out).toBe("");
  });
});

describe("work gate", () => {
  const deny = { allow: false, reason: "agentnet plan gate: set your plan first" };
  test("gemini deny prints decision deny with the plan text, and no ToolStarted", async () => {
    const w = world(deny);
    const r = await runHook("gemini", fx("gemini", "BeforeTool"), w.deps);
    expect(JSON.parse(r.out)).toEqual({ decision: "deny", reason: deny.reason });
    expect(r.exit).toBe(0);
    expect(events(w.calls)).toEqual([]);
  });
  test("codex deny prints the PreToolUse hookSpecificOutput form", async () => {
    const w = world(deny);
    const r = await runHook("codex", fx("codex", "PreToolUse"), w.deps);
    expect(JSON.parse(r.out)).toEqual({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: deny.reason } });
    expect(events(w.calls)).toEqual([]);
  });
  test("a gate with no reason gets the plugin's text", async () => {
    const w = world({ allow: false });
    const r = await runHook("gemini", fx("gemini", "BeforeTool"), w.deps);
    expect(JSON.parse(r.out).reason).toContain("plan_set");
  });
  test("service down: the gate lets the call through and the hook exits 0", async () => {
    const w = world(null);
    const r = await runHook("codex", fx("codex", "PreToolUse"), w.deps);
    expect(r).toEqual({ out: "", exit: 0 });
  });
  test("no token: nothing is sent, exit 0", async () => {
    const w = world();
    const r = await runHook("codex", fx("codex", "PreToolUse"), { ...w.deps, token: "" });
    expect(w.calls).toEqual([]);
    expect(r).toEqual({ out: "", exit: 0 });
  });
});

test("gemini SessionEnd fires more than once per exit: one bye", async () => {
  const w = world();
  for (let i = 0; i < 3; i++) await runHook("gemini", fx("gemini", "SessionEnd"), w.deps);
  expect(w.calls.map((x) => x.path)).toEqual(["/bye"]);
  expect(w.calls[0]!.body).toEqual({ reason: "exit" });
});

describe("tables are data", () => {
  test("every provider has a table with distinct tool prefix", () => {
    expect(Object.keys(TABLES).sort()).toEqual(["antigravity", "codex", "gemini"]);
    expect(TABLES.codex.agentnetPrefix).toBe("mcp__agentnet__");
    expect(TABLES.gemini.agentnetPrefix).toBe("mcp_agentnet_");
  });
});

describe("the script as a process", () => {
  test("pipes a payload in, posts to the stub service, prints nothing, exits 0 under 3 s", async () => {
    const seen: string[] = [];
    const srv = Bun.serve({ port: 0, fetch(r) { seen.push(`${r.method} ${new URL(r.url).pathname}`); return new Response(new URL(r.url).pathname.endsWith("/gate") ? '{"allow":true}' : "{}"); } });
    const dir = (await import("node:fs")).mkdtempSync(join((await import("node:os")).tmpdir(), "hk-"));
    const tf = join(dir, "token"); (await import("node:fs")).writeFileSync(tf, "secret-token\n");
    const t0 = Date.now();
    const p = Bun.spawn(["bun", join(import.meta.dir, "hook.ts"), "codex"], { stdin: new Blob([JSON.stringify(fx("codex", "PreToolUse"))]), stdout: "pipe", stderr: "pipe", env: { ...process.env, AGENTNET_URL: `http://127.0.0.1:${srv.port}/api/v1/agentnet`, AGENTNET_TOKEN_FILE: tf } });
    const out = await new Response(p.stdout).text();
    expect(await p.exited).toBe(0);
    srv.stop(true);
    expect(out.trim()).toBe("");
    expect(seen).toEqual(["GET /api/v1/agentnet/gate", "POST /api/v1/agentnet/events"]);
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(await new Response(p.stderr).text()).not.toContain("secret-token");
  });
});

/** A stub service for permission asks. `answers`: what each GET /permission/:id returns, in order (then pending forever). */
function permWorld(o: { post?: "down" | "noid"; answers?: any[]; gate?: any } = {}) {
  const calls: Call[] = [];
  let n = 0, posts = 0;
  const fetch = (async (url: string, init: any = {}) => {
    const path = new URL(url).pathname.replace("/api/v1/agentnet", "");
    calls.push({ method: init.method ?? "GET", path, body: init.body ? JSON.parse(init.body) : undefined });
    if (path === "/gate") return new Response(JSON.stringify(o.gate ?? { allow: true }));
    if (path === "/permission") {
      if (o.post === "down") throw new Error("down");
      if (o.post === "noid") return new Response("{}", { status: 500 });
      posts++;
      return new Response(JSON.stringify({ id: `id-${posts}` }), { status: 201 });
    }
    if (path.startsWith("/permission/") && init.method === "GET") {
      const a = (o.answers ?? [])[n++];
      if (a === "down") throw new Error("down");
      return new Response(JSON.stringify(a ?? { state: "pending" }));
    }
    if (path.endsWith("/clear")) return new Response(null, { status: 204 });
    return new Response("{}");
  }) as unknown as typeof globalThis.fetch;
  const deps = { fetch, url: "http://127.0.0.1:1/api/v1/agentnet", token: "tok", ppid: 1, askWaitMs: 60, gapMs: 1, downMs: 30 };
  return { calls, deps };
}
const paths = (calls: Call[]) => calls.map((c) => `${c.method} ${c.path}`);
const CODEX_ALLOW = { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow", message: "Allowed by the owner in agentnet." } } };

describe("permission asks", () => {
  test("codex allow: posts the ask, AwaitingInput, prints the exact allow form, clears", async () => {
    const w = permWorld({ answers: [{ state: "pending" }, { state: "answered", decision: { behavior: "allow", updatedPermissions: [{ x: 1 }] } }] });
    const r = await runHook("codex", fx("codex", "PermissionRequest"), w.deps);
    expect(JSON.parse(r.out)).toEqual(CODEX_ALLOW);
    expect(r.exit).toBe(0);
    expect(events(w.calls).map((e) => e.type)).toEqual(["AwaitingInput"]);
    const post = w.calls.find((c) => c.path === "/permission")!;
    expect(post.body).toMatchObject({ tool: "Bash", input: { command: "touch /work/outside-probe.txt" }, reason: expect.stringContaining("outside the writable workspace") });
    expect(paths(w.calls).at(-1)).toBe("POST /permission/id-1/clear");
    expect(r.out).not.toContain("updated");
  });
  test("codex deny carries the owner's message", async () => {
    const w = permWorld({ answers: [{ state: "answered", decision: { behavior: "deny", message: "No, not there." } }] });
    const r = await runHook("codex", fx("codex", "PermissionRequest"), w.deps);
    expect(JSON.parse(r.out)).toEqual({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "deny", message: "No, not there." } } });
    expect(paths(w.calls).at(-1)).toBe("POST /permission/id-1/clear");
  });
  test("codex timeout: deny with a clear reason, ask cleared", async () => {
    const w = permWorld();
    const r = await runHook("codex", fx("codex", "PermissionRequest"), w.deps);
    const d = JSON.parse(r.out).hookSpecificOutput.decision;
    expect(d.behavior).toBe("deny");
    expect(d.message).toContain("did not answer in time");
    expect(Object.keys(JSON.parse(r.out).hookSpecificOutput).sort()).toEqual(["decision", "hookEventName"]);
    expect(paths(w.calls).at(-1)).toBe("POST /permission/id-1/clear");
  });
  test("codex service down at the post: deny, fail closed", async () => {
    const w = permWorld({ post: "down" });
    const r = await runHook("codex", fx("codex", "PermissionRequest"), w.deps);
    const d = JSON.parse(r.out).hookSpecificOutput.decision;
    expect(d.behavior).toBe("deny");
    expect(d.message).toContain("service");
  });
  test("codex service goes down while waiting: deny", async () => {
    const w = permWorld({ answers: ["down", "down", "down", "down", "down", "down", "down", "down", "down", "down", "down", "down", "down", "down", "down", "down", "down", "down", "down", "down"] });
    const r = await runHook("codex", fx("codex", "PermissionRequest"), { ...w.deps, askWaitMs: 5000, gapMs: 5 });
    expect(JSON.parse(r.out).hookSpecificOutput.decision.message).toContain("service");
    expect(paths(w.calls).at(-1)).toBe("POST /permission/id-1/clear");
  });
  test("a restarted service forgot the ask: it is posted again", async () => {
    const w = permWorld({ answers: [{ state: "gone" }, { state: "answered", decision: { behavior: "allow" } }] });
    const r = await runHook("codex", fx("codex", "PermissionRequest"), w.deps);
    expect(JSON.parse(r.out)).toEqual(CODEX_ALLOW);
    expect(w.calls.filter((c) => c.path === "/permission")).toHaveLength(2);
  });
  test("an abort (the CLI killed the hook) clears the ask", async () => {
    const w = permWorld();
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 15);
    await runHook("codex", fx("codex", "PermissionRequest"), { ...w.deps, askWaitMs: 5000, signal: ac.signal });
    expect(paths(w.calls).at(-1)).toBe("POST /permission/id-1/clear");
  });

  const shell = fx("gemini", "BeforeTool");
  test("gemini allow prints nothing and records the tool start", async () => {
    const w = permWorld({ answers: [{ state: "answered", decision: { behavior: "allow" } }] });
    const r = await runHook("gemini", shell, w.deps);
    expect(r).toEqual({ out: "", exit: 0 });
    expect(events(w.calls).map((e) => e.type)).toEqual(["AwaitingInput", "ToolStarted"]);
    expect(paths(w.calls)).toContain("POST /permission/id-1/clear");
  });
  test("gemini deny prints the decision deny form", async () => {
    const w = permWorld({ answers: [{ state: "answered", decision: { behavior: "deny", message: "Stop." } }] });
    const r = await runHook("gemini", shell, w.deps);
    expect(JSON.parse(r.out)).toEqual({ decision: "deny", reason: "Stop." });
    expect(events(w.calls).map((e) => e.type)).toEqual(["AwaitingInput"]);
  });
  test("gemini timeout and service down deny with a reason", async () => {
    const t = permWorld();
    const a = JSON.parse((await runHook("gemini", shell, t.deps)).out);
    expect(a.decision).toBe("deny");
    expect(a.reason).toContain("did not answer in time");
    const d = permWorld({ post: "down" });
    const b = JSON.parse((await runHook("gemini", shell, d.deps)).out);
    expect(b.decision).toBe("deny");
    expect(b.reason).toContain("service");
  });
  test("gemini asks only for shell, write and outside MCP tools", async () => {
    for (const [tool, asked] of [["run_shell_command", true], ["write_file", true], ["replace", true], ["mcp_other_do", true], ["mcp_agentnet_plan_set", false], ["web_fetch", false], ["read_file", false]] as const) {
      const w = permWorld({ answers: [{ state: "answered", decision: { behavior: "allow" } }] });
      await runHook("gemini", { ...shell, tool_name: tool }, w.deps);
      expect(w.calls.some((c) => c.path === "/permission")).toBe(asked);
    }
  });
  test("gemini gate deny wins before any ask", async () => {
    const w = permWorld({ gate: { allow: false, reason: "plan first" } });
    const r = await runHook("gemini", shell, w.deps);
    expect(JSON.parse(r.out)).toEqual({ decision: "deny", reason: "plan first" });
    expect(w.calls.some((c) => c.path === "/permission")).toBe(false);
  });
  test("gemini Notification ToolPermission stays AwaitingInput only", async () => {
    const w = permWorld();
    const r = await runHook("gemini", fx("gemini", "Notification"), w.deps);
    expect(r.out).toBe("");
    expect(w.calls.some((c) => c.path.startsWith("/permission"))).toBe(false);
  });
});
