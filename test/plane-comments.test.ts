// Work id job 5 (docs/plans/work-id-spec-2026-12-06.md 3.4 plane_comment, channel C): the Plane sync posts the new owner comments
// of goal issues to POST /agentnet-panel/plane-comments. Each is one work_artifacts row (kind plane_comment, key = Plane comment id,
// data {author, text}) on its goal, and one artifact line in work_events. A second post of the same comment adds nothing.
import { beforeAll, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-plc-"));
process.env.AGENTNET_OWNER_ASKS = "1";
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { db, useDatabase } = await import("../src/core/db");
const { tracing } = await import("../src/core/http");
type Env = import("../src/core/http").Env;
const st = await import("../src/net/store");
const oa = await import("../src/net/ownerAsks");
const bind = await import("../src/net/artifacts/bind");
const pc = await import("../src/net/artifacts/plane");

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); pc.planeCommentRoutes(api); app.route("/api/v1", api);
const send = (body: unknown) => app.request("/api/v1/agentnet-panel/plane-comments", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const T0 = Date.parse("2026-12-06T21:00:00Z");

beforeAll(() => { useDatabase(new Database(":memory:")); st._reset(); oa.ensureSchema(); bind.ensureArtifactSchema(); });

test("an owner comment from Plane becomes one plane_comment row on its goal, once", async () => {
  const g = (oa.rootGoal("pull owner comments from Plane into the index", T0) as { id: number }).id;
  const c = { goal: g, id: "5e01-c1", author: "owner", text: "the header is cut on my phone", at: T0 + 1000 };
  const r = await send({ comments: [c, { goal: 999_999, id: "x", author: "a", text: "t", at: T0 }, { goal: g, text: "no id" }] });
  expect(r.status).toBe(200);
  expect(await r.json()).toEqual({ added: 1, known: 0, refused: [{ id: "x", why: "no goal G999999" }, { id: null, why: "plane_comment: no key in the raw value" }] });
  const rows = db().query("SELECT goal_id, kind, key, how, data_json, at FROM work_artifacts WHERE kind = 'plane_comment'").all() as { goal_id: number; key: string; how: string; data_json: string; at: number }[];
  expect(rows.map((x) => [x.goal_id, x.key, x.how, JSON.parse(x.data_json), x.at])).toEqual([[g, "5e01-c1", "owner", { author: "owner", text: "the header is cut on my phone" }, T0 + 1000]]);
  expect(db().query("SELECT count(*) AS n FROM work_events WHERE goal_id = ? AND type = 'artifact' AND json_extract(data_json, '$.kind') = 'plane_comment'").get(g)).toEqual({ n: 1 });
  expect(await (await send({ comments: [c] })).json()).toEqual({ added: 0, known: 1, refused: [] });
  expect((await send({ comments: "nope" })).status).toBe(422);
});
