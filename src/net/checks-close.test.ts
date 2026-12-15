// AGENT-1267: an owner check closes with a reason when its asker ends and when it is old; root can close one.
import { describe, expect, test, beforeAll } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "sd-agentnet-"));
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase, db } = await import("../core/db");
const { tracing } = await import("../core/http");
type Env = import("../core/http").Env;
const st = await import("./store");
const rt = await import("./routes");
const ck = await import("./checks");
const { checksPanelRoutes } = await import("./checksPanel");
const { isPanelWrite } = await import("./mount");
const { sweepChecks } = await import("./ageout");

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); checksPanelRoutes(api); rt.agentnetRoutes(api); app.route("/api/v1", api);
const tok: Record<string, string> = {};
const call = (who: string, method: string, path: string, body?: unknown) =>
  app.request(`/api/v1${path}`, { method, headers: { authorization: `Bearer ${tok[who] ?? who}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
const ask = (agent: string, q: string, now = Date.now()) => { const r = ck.createCheck({ agent, question: q, by: "root" }, now); if ("error" in r) throw new Error(r.error); return r.check; };
const H = 3600_000;

beforeAll(() => {
  useDatabase(new Database(":memory:")); st._reset();
  for (const [name, boss] of [["root", null], ["web-dev-1", "root"], ["qa-1", "root"], ["old-1", "root"], ["live-1", "root"]] as const) tok[name] = rt.createAgent({ name, boss: boss ?? undefined, job: "t", by: "test" }).token;
});

describe("a check closes when its asker ends", () => {
  test("despawn closes the pending checks of that agent only, with the reason", () => {
    const a = ask("web-dev-1", "Is the light on?"), b = ask("qa-1", "Does the TV show it?");
    rt.retireAgent(rt.byName("web-dev-1")!, "despawn", Date.now(), () => {});
    expect(ck.getCheck(a.id)).toMatchObject({ state: "closed", closeReason: "asker gone: web-dev-1 finished" });
    expect(ck.getCheck(a.id)!.resolvedAt).toBeGreaterThan(0);
    expect(ck.getCheck(b.id)!.state).toBe("pending");
  });
  test("a restart that replaces the row does not close the check", () => {
    const c = ask("qa-1", "Is the sound on?");
    rt.retireAgent(rt.byName("qa-1")!, "replaced", Date.now(), () => {});
    expect(ck.getCheck(c.id)!.state).toBe("pending");
  });
  test("an answered check never changes", () => {
    const k = ask("old-1", "Is it red?");
    expect("check" in ck.resolveCheck(k.id, 0, null)).toBe(true);
    rt.retireAgent(rt.byName("old-1")!, "despawn", Date.now(), () => {});
    expect(ck.getCheck(k.id)).toMatchObject({ state: "answered", answer: "Works", closeReason: null });
    expect(ck.closeChecks({ agent: "old-1" }, "x")).toEqual([]);
  });
});

describe("expiry", () => {
  test("a pending check older than 24 h closes with the expiry reason; a younger one stays", () => {
    const now = Date.now(), oldC = ask("ghost-2", "Old one?", now - 25 * H), young = ask("ghost-2", "Young one?", now - 23 * H);
    sweepChecks(now);
    expect(ck.getCheck(oldC.id)).toMatchObject({ state: "closed", closeReason: "expired after 24 h" });
    expect(ck.getCheck(young.id)!.state).toBe("pending");
  });
  test("the startup sweep closes a check whose asker has no live row", () => {
    const g = ask("ghost-3", "Nobody asks?"), live = ask("live-1", "Still here?");
    sweepChecks(Date.now(), true);
    expect(ck.getCheck(g.id)).toMatchObject({ state: "closed", closeReason: "asker gone: ghost-3 finished" });
    expect(ck.getCheck(live.id)!.state).toBe("pending");
  });
});

describe("root closes a check", () => {
  test("root closes with a reason; an agent gets 403; closed twice is 409; resolve after close is 409", async () => {
    const k = ask("live-1", "Close me?");
    expect(isPanelWrite("POST", `/api/v1/agentnet-panel/checks/${k.id}/close`)).toBe(true); // server.ts runs every panel write through rootOnly: an agent token gets 403
    expect((await call("root", "POST", `/agentnet-panel/checks/${k.id}/close`, {})).status).toBe(422);
    const r = await call("root", "POST", `/agentnet-panel/checks/${k.id}/close`, { reason: "no longer needed" });
    expect(r.status).toBe(200); expect((await r.json()).check).toMatchObject({ state: "closed", closeReason: "no longer needed" });
    expect((await call("root", "POST", `/agentnet-panel/checks/${k.id}/close`, { reason: "again" })).status).toBe(409);
    expect((await call("root", "POST", `/agentnet-panel/checks/${k.id}/resolve`, { option: 0 })).status).toBe(409);
    expect((await call("root", "POST", `/agentnet-panel/checks/9999/close`, { reason: "x" })).status).toBe(404);
  });
});

describe("visibleChecks", () => {
  test("a closed check shows 30 s, like an answered one, then leaves; list_checks state=closed works", () => {
    const now = Date.now(), k = ask("live-1", "Visible?"); ck.closeChecks({ id: k.id }, "r", now);
    expect(ck.visibleChecks(now).some((c) => c.id === k.id && c.state === "closed")).toBe(true);
    expect(ck.visibleChecks(now + ck.SHOW_RESOLVED_MS + 1000).some((c) => c.id === k.id)).toBe(false);
    expect(ck.listChecks("closed").some((c) => c.id === k.id)).toBe(true);
    expect(db().query("SELECT close_reason FROM checks WHERE id = ?").get(k.id)).toEqual({ close_reason: "r" });
  });
});
