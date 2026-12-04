// The kinds registry and the work_draft refusals (docs/plans/sidekick-architecture.md 4.1, 8.2; checks A1 to A3).
import { beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-works-kinds-"));
const { Database } = await import("bun:sqlite");
const { useDatabase, db } = await import("../../core/db");
const { createAgent } = await import("../routes");
const { worksRoutes } = await import("./routes");
const { onWorksEvent } = await import("./events");
const { KINDS, checkContent, kindById, openKinds } = await import("./kinds");
const st = await import("../store");
import type { Env } from "../../core/http";

const app = new Hono<Env>(); const api = new Hono<Env>(); worksRoutes(api); app.route("/api/v1", api);
const json = (body: unknown, token: string) => ({ method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
let agent: { id: string; token: string };
beforeEach(() => { useDatabase(new Database(":memory:")); st._reset(); agent = createAgent({ name: "writer", by: "t" }); });
const tool = (b: unknown) => app.request("/api/v1/agentnet/works/draft", json(b, agent.token));
const count = () => (db().query("SELECT COUNT(*) n FROM works").get() as { n: number }).n;

/** One valid open call per kind an agent opens. A kind added to kinds.ts without a fixture fails "every kind". */
const FIXTURES: Record<string, Record<string, unknown>> = {
  tickets: { items: [{ id: "t1", title: "Sign-in page" }], meta: { project: "ABC" } },
  checklist: { items: [{ id: "c1", text: "Tests pass" }] },
  table: { meta: { columns: ["Service", "Port"] }, items: [{ id: "r1", cells: ["web", "4100"] }] },
  text: { body: "Ship it on Friday.", meta: { format: "message" } },
  review: { meta: { pr: "https://github.com/o/r/pull/1", suggested: "changes" }, items: [{ id: "f1", kind: "bug", text: "Null check missing", file: "src/a.ts", line: 4 }] },
};

describe("draft alias", () => {
  test("open {kind: draft, title, meta: {body}} with no items answers 200 and a text work with that body", async () => {
    const r = await tool({ op: "open", kind: "draft", title: "Release note", meta: { body: "v0.9 ships the panel." } });
    expect(r.status).toBe(200);
    const a = await r.json() as { id: number; chip: string; status: string; rev: number };
    expect(a).toMatchObject({ status: "open", rev: 1 });
    expect(a.chip).toMatch(/^:ref\[[A-Za-z0-9]{12} Release note\]$/);
    const d = await (await app.request(`/api/v1/agentnet-panel/works/${a.id}/draft`)).json() as { draft: { kind: string; body: string; meta: Record<string, unknown> } };
    expect(d.draft).toMatchObject({ kind: "text", body: "v0.9 ships the panel.", meta: {} });
    expect((db().query("SELECT kind FROM works WHERE id = ?").get(a.id) as { kind: string }).kind).toBe("text");
  });
  test("the old kind takes the joined items' text as the body", async () => {
    const a = await (await tool({ op: "open", kind: "draft", title: "Note", items: [{ text: "one" }, { text: "two" }] })).json() as { id: number };
    const d = await (await app.request(`/api/v1/agentnet-panel/works/${a.id}/draft`)).json() as { draft: { body: string; items: unknown[] } };
    expect(d.draft).toMatchObject({ body: "one\n\ntwo", items: [] });
  });
});

describe("refused", () => {
  test("text with no body: 400, errors[0].path = body, an example, and no row, chip or event", async () => {
    const seen: unknown[] = []; const off = onWorksEvent((e) => seen.push(e));
    const before = count(), refs = (db().query("SELECT COUNT(*) n FROM refs").get() as { n: number }).n;
    const r = await tool({ op: "open", kind: "text", title: "Release note" });
    off();
    expect(r.status).toBe(400);
    const p = await r.json() as { detail: string; errors: { path: string; rule: string; message: string }[]; example: Record<string, unknown> };
    expect(p.errors[0]).toMatchObject({ path: "body", rule: "required" });
    expect(p.errors[0]!.message).toContain("16000");
    expect(p.example).toMatchObject({ op: "open", kind: "text" });
    expect(count()).toBe(before);
    expect((db().query("SELECT COUNT(*) n FROM refs").get() as { n: number }).n).toBe(refs);
    expect(seen).toEqual([]);
  });
  test("one error per failing path; a table row with the wrong cell count", async () => {
    const r = await tool({ op: "open", kind: "tickets", title: "x", items: [{ id: "a", title: "ok" }, { id: "b" }, { id: "c", title: "" }] });
    const p = await r.json() as { errors: { path: string }[] };
    expect(p.errors.map((e) => e.path)).toEqual(["items[1].title", "items[2].title"]);
    const t = await (await tool({ op: "open", kind: "table", title: "x", meta: { columns: ["a", "b"] }, items: [{ id: "r1", cells: ["1"] }] })).json() as { errors: { path: string; rule: string }[] };
    expect(t.errors).toEqual([expect.objectContaining({ path: "items[0].cells", rule: "columns" })]);
  });
  test("an unknown kind and the tracked kind are refused at open", async () => {
    expect((await (await tool({ op: "open", kind: "nope", title: "x" })).json() as { errors: { path: string }[] }).errors[0]!.path).toBe("kind");
    expect((await tool({ op: "open", kind: "tracked", title: "x" })).status).toBe(400);
    expect(count()).toBe(0);
  });
  test("an update that breaks the schema is refused and changes nothing", async () => {
    const a = await (await tool({ op: "open", kind: "checklist", title: "x", items: [{ id: "c1", text: "one" }] })).json() as { id: number; rev: number };
    const r = await tool({ op: "update", id: a.id, remove: ["c1"] });
    expect(r.status).toBe(400);
    expect((await r.json() as { errors: { path: string }[] }).errors[0]!.path).toBe("items");
    const d = await (await app.request(`/api/v1/agentnet-panel/works/${a.id}/draft`)).json() as { draft: { rev: number; items: unknown[] } };
    expect(d.draft).toMatchObject({ rev: 1, items: [{ id: "c1", text: "one" }] });
  });
});

describe("every kind", () => {
  const agentKinds = KINDS.filter((k) => k.opens === "agent");
  test("the tool's enum is the registry's agent kinds plus the old alias", () => {
    expect(openKinds()).toEqual([...agentKinds.map((k) => k.id), "draft"]);
  });
  for (const k of agentKinds) {
    test(`${k.id}: refuses its empty payload, accepts its fixture, the example passes too`, async () => {
      expect(FIXTURES[k.id]).toBeDefined();
      expect(checkContent(k, { items: [], meta: {}, body: null }).length).toBeGreaterThan(0);
      const empty = await tool({ op: "open", kind: k.id, title: "x" });
      expect(empty.status).toBe(400);
      const ok = await tool({ op: "open", kind: k.id, title: "x", ...FIXTURES[k.id] });
      expect(ok.status).toBe(200);
      expect(((await ok.json()) as { status: string }).status).toBe("open");
      expect((await tool(k.example)).status).toBe(200);
    });
  }
  test("the tracked kind has no content and is not opened by the tool", () => {
    const t = kindById("tracked")!;
    expect(t).toMatchObject({ opens: "owner", content: null, labels: { closed: "Paused" } });
    expect(t.states).toEqual(["open", "done", "closed"]);
  });
});

describe("review", () => {
  test("review is a kind: a pr address is required, findings are optional, a finding needs kind and text", async () => {
    const k = kindById("review")!;
    expect(k).toMatchObject({ id: "review", opens: "agent" });
    expect(checkContent(k, { items: [], meta: {}, body: null }).map((e) => e.path)).toEqual(["meta.pr"]);
    expect(checkContent(k, { items: [], meta: { pr: "https://github.com/o/r/pull/2" }, body: null })).toEqual([]);
    const errs = checkContent(k, { items: [{ id: "f1", kind: "typo", text: "" }], meta: { pr: "https://github.com/o/r/pull/2", suggested: "maybe" }, body: null });
    expect(errs.map((e) => [e.path, e.rule])).toEqual([["meta.suggested", "enum"], ["items[0].text", "required"], ["items[0].kind", "enum"]]);
    const r = await tool({ op: "open", kind: "review", title: "Review of PR 2", ...FIXTURES.review, ready: true });
    expect(((await r.json()) as { status: string }).status).toBe("waiting");
  });
});

describe("tool schema", () => {
  test("the plugin's copy of the kinds equals kinds.ts (bun scripts/sync-kinds.ts writes it)", async () => {
    const { kindsLine } = await import("../../../scripts/sync-kinds");
    const reg = await Bun.file(join(import.meta.dir, "../../../plugin/hooks/register.ts")).text();
    expect(reg).toContain(kindsLine());
    expect(reg.match(/const WORK_KINDS: /g)?.length).toBe(1);
  });
});

describe("tool", () => {
  test("meta tool", async () => {
    const ok = await tool({ op: "open", kind: "tickets", title: "Release tickets", items: [{ id: "t1", title: "Cut 0.8.8" }], meta: { project: "ABC", tool: "jira" } });
    expect(ok.status).toBe(200);
    const bad = await tool({ op: "open", kind: "text", title: "Reply", body: "Thanks", meta: { tool: "myspace" } });
    expect(bad.status).toBe(400);
    const e = await bad.json() as { errors: { path: string; message: string }[] };
    expect(e.errors[0]!.path).toBe("meta.tool");
    expect(e.errors[0]!.message).toContain("jira");
    expect(e.errors[0]!.message).toContain("x");
    expect(count()).toBe(1);
  });
});
