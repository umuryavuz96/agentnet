// AGENT-1289 job 4: a spawn with no named provider runs on the top suggestion of the router (suggest()); a named provider or model wins;
// the audit line shows the real provider and model. suggest() is a stub here: job 3 owns the ranking.
import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LOOP } from "./helpers";

const home = mkdtempSync(join(tmpdir(), "an-sroute-"));
process.env.AGENTNET_HOME ??= home;
const ENV = ["AGENTNET_USAGE_FILE", "USAGE_GUARD_FILE", "USAGE_OVERRIDE_FILE"];
beforeAll(() => {
  writeFileSync(join(home, "usage.json"), JSON.stringify({ last: { fetchedAt: Date.now() / 1000, windows: [{ key: "five_hour", pct: 10, resetsAt: null, hours: 5 }] } }));
  process.env.AGENTNET_USAGE_FILE = join(home, "usage.json"); process.env.USAGE_GUARD_FILE = join(home, "none"); process.env.USAGE_OVERRIDE_FILE = join(home, "none2");
});
const { RouteBlocked } = await import("../src/net/autoroute");
type Sug = { provider: string; account: string; model: string; effort: string | null; tier: "small" | "medium" | "big" | "top"; reason: string };
let answer: (() => Sug[]) | null = () => [];
const real = await import("../src/net/rankModels"); // the mock below passes through to it when `answer` is null: bun shares mock.module with every later file of the run
let asked: { tier: string; effort: string | null }[] = [];
mock.module("../src/net/rankModels", () => ({ ...real, suggest: async (tier: "small" | "medium" | "big" | "top", effort: string | null, now?: number) => { if (!answer) return real.suggest(tier, effort, now); asked.push({ tier, effort }); return answer(); } }));
const { buildApp, makeFetch } = await import("../src/server");
const runtime = await import("../src/runtime");
const { apiRuntime } = await import("../src/runtime/api");
const { db } = await import("../src/core/db");
const HOME = (await import("../src/core/config")).ROOT;
{ const store = await import("../src/net/store"); const { Database } = await import("bun:sqlite"); const { useDatabase } = await import("../src/core/db"); useDatabase(new Database(":memory:")); store._reset(); }
const ALT = "fake-alt", OTHER = "fake-other";
for (const kind of [ALT, OTHER]) runtime.registerRuntime({ ...apiRuntime({ config: () => null }), kind, async start() { return { state: "done" }; } });
afterAll(() => { answer = null; for (const k of ENV) delete process.env[k]; runtime.unregisterRuntime(ALT); runtime.unregisterRuntime(OTHER); });
const f = makeFetch(buildApp());
const ROOT_T = readFileSync(join(HOME, "run/root.token"), "utf8").trim();
const spawn = (b: Record<string, unknown>) => f(new Request("http://x/v1/admin/spawn", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${ROOT_T}` }, body: JSON.stringify({ job: "j", goal: "spawn route check done", ...b }) }), LOOP);
const row = (name: string) => db().query("SELECT provider, model, audit FROM agents WHERE name = ?").get(name) as { provider: string | null; model: string | null; audit: string | null } | null;
const sug = (provider: string, model: string): Sug => ({ provider, account: "main", model, effort: null, tier: "big", reason: "stub" });

describe("spawn takes the top suggestion of the router", () => {
  test("no provider named: the top suggestion runs it; the audit line has final=, account=, tier=, from=router", async () => {
    answer = () => [sug(ALT, "alt-big"), sug("claude-code", "claude-x")];
    const r = await spawn({ name: "sr-top" }); expect(r.status).toBe(201);
    const result = await r.json() as { provider: string; model: string; audit: string };
    expect(result).toMatchObject({ provider: ALT, model: "alt-big" });
    expect(result.audit).toContain(`final=${ALT}/alt-big`); expect(result.audit).not.toMatch(/(?:^|\s)model=/);
    const a = row("sr-top"); expect(a?.provider).toBe(ALT); expect(a?.model).toBe("alt-big");
    expect(a?.audit).toContain(`final=${ALT}/alt-big`); expect(a?.audit).toMatch(/tier=(small|medium|big|top)/); expect(a?.audit).toContain("account=main"); expect(a?.audit).toContain("from=router"); expect(a?.audit).not.toMatch(/(?:^|\s)model=/);
    expect(asked.at(-1)?.tier).toMatch(/^(small|medium|big|top)$/);
  });
  test("the default provider at its stop line stops no other provider; alone it refuses with 409", async () => {
    const file = join(home, "usage.json"), was = readFileSync(file, "utf8");
    const set = (pct: number) => writeFileSync(file, JSON.stringify({ last: { fetchedAt: Date.now() / 1000, windows: [{ key: "five_hour", pct, resetsAt: null, hours: 5 }] } }));
    try {
      set(100); answer = () => [sug(ALT, "alt-big")];
      const r = await spawn({ name: "sr-full" }); expect(r.status).toBe(201);
      expect(row("sr-full")).toMatchObject({ provider: ALT, model: "alt-big" });
      expect(row("sr-full")!.audit).not.toMatch(/(?:^|\s)usage=/); // never another account's number without its name
      answer = () => []; expect((await spawn({ name: "sr-full-2" })).status).toBe(409); expect(row("sr-full-2")).toBeNull();
      answer = () => [sug(ALT, "alt-big")]; expect((await spawn({ name: "sr-full-3", model: "haiku" })).status).toBe(409);
    } finally { writeFileSync(file, was); }
  });
  test("a named provider wins; only its own top suggestion counts", async () => {
    answer = () => [sug(ALT, "alt-big"), sug(OTHER, "other-big")];
    const r = await spawn({ name: "sr-named", provider: OTHER }); expect(r.status).toBe(201);
    const a = row("sr-named"); expect(a?.provider).toBe(OTHER); expect(a?.model).toBe("other-big"); expect(a?.audit).toContain(`final=${OTHER}/other-big`);
  });
  test("a named model skips the router for the model; the provider stays the default", async () => {
    answer = () => [sug(ALT, "alt-big")];
    const r = await spawn({ name: "sr-model", model: "haiku" }); expect(r.status).toBe(201);
    const a = row("sr-model"); expect(a?.provider ?? "claude-code").toBe("claude-code"); expect(a?.model).toBe("haiku"); expect(a?.audit).toContain("final=claude-code/haiku"); expect(a?.audit).toContain("from=argument");
  });
  test("every provider out: 429 PROVIDER_AT_LIMIT with the reasons; nothing is made", async () => {
    answer = () => { throw new RouteBlocked("claude-code: at its limit; fake-alt: signed out", ["claude-code: at its limit", "fake-alt: signed out"]); };
    const r = await spawn({ name: "sr-out" }); expect(r.status).toBe(429);
    const t = await r.json() as { code?: string }; expect(t.code).toBe("PROVIDER_AT_LIMIT"); expect(JSON.stringify(t)).toContain("signed out"); expect((t as { reasons?: string[] }).reasons).toEqual(["claude-code: at its limit", "fake-alt: signed out"]);
    expect(row("sr-out")).toBeNull();
  });
  test("no suggestion at all: the spawn runs as before on the picker's model", async () => {
    answer = () => [];
    const r = await spawn({ name: "sr-none" }); expect(r.status).toBe(201);
    expect(row("sr-none")?.audit).toContain("final=claude-code/");
  });
  test("Claude in eco: the router gets the UNCAPPED tier, so eco on one provider never caps another", async () => {
    writeFileSync(join(home, "usage.json"), JSON.stringify({ last: { fetchedAt: Date.now() / 1000, windows: [{ key: "five_hour", pct: 92, resetsAt: Date.now() / 1000 + 3600, hours: 5 }] } }));
    try {
      answer = () => [sug(ALT, "alt-big")]; asked = [];
      const r = await spawn({ name: "sr-eco", risk: 3 }); expect(r.status).toBe(201);
      expect(asked.at(-1)?.tier).toBe("big"); expect(row("sr-eco")?.audit).toContain("mode=eco"); expect(row("sr-eco")?.provider).toBe(ALT);
    } finally { writeFileSync(join(home, "usage.json"), JSON.stringify({ last: { fetchedAt: Date.now() / 1000, windows: [{ key: "five_hour", pct: 10, resetsAt: null, hours: 5 }] } })); }
  });
  test("no provider is connected or read at all: the router has no data, the spawn runs as before", async () => {
    answer = () => { throw new RouteBlocked("no provider can run a big job", ["claude-code signed out", "fake-alt: no reading"]); };
    const r = await spawn({ name: "sr-nodata" }); expect(r.status).toBe(201);
  });
  test("a spawn runs no provider binary: the usage of every provider is read from what is kept", async () => {
    const { chmodSync, existsSync } = await import("node:fs");
    const marker = join(home, "agy-ran"), bin = join(home, "fake-agy");
    writeFileSync(bin, `#!/bin/sh\ntouch ${marker}\necho '{}'\n`); chmodSync(bin, 0o755);
    const was = process.env.AGENTNET_ANTIGRAVITY_BIN; process.env.AGENTNET_ANTIGRAVITY_BIN = bin;
    const { _resetLimits } = await import("../src/runtime/antigravityUsage"); _resetLimits();
    const { _resetSignIn } = await import("../src/net/connections/providers"); _resetSignIn();
    answer = null; // the real suggest(): it reads the snapshot of every provider
    try { const r = await spawn({ name: "sr-nobin" }); expect(r.status).toBe(201); (await import("../src/net/providerSnapshot")).providerSnapshot(); await Bun.sleep(300); expect(existsSync(marker)).toBe(false); }
    finally { if (was === undefined) delete process.env.AGENTNET_ANTIGRAVITY_BIN; else process.env.AGENTNET_ANTIGRAVITY_BIN = was; _resetLimits(); }
  });
});
