// The Submit of a pasted code posts to the PANEL path. It got 404 "no such route" because the panel mount listed only start|finish|disconnect.
// This calls the panel path through the whole app (mount, access, route), the way the page does.
import { beforeAll, expect, test } from "bun:test";
import { LOOP, rootToken } from "../../../test/helpers";

const { Database } = await import("bun:sqlite");
(await import("../../core/db")).useDatabase(new Database(":memory:")); (await import("../store"))._reset();
const { buildApp, makeFetch } = await import("../../server");
const f = makeFetch(buildApp());
let root = "";
beforeAll(async () => { root = await rootToken(); });
const post = async (path: string, body: unknown) => {
  const r = await f(new Request(`http://x${path}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${root}` }, body: JSON.stringify(body) }), LOOP);
  return { status: r.status, text: await r.text() };
};

test("panel path .../providers/claude-code/code reaches the route: no sign-in waits, so 409, not 404", async () => {
  const r = await post("/v1/panel/connections/providers/claude-code/code", { code: "abc" });
  expect(r.status).toBe(409);
  expect(r.text).not.toContain("no such route");
});

test("every provider action of the panel list is routed (none answers 404 no such route)", async () => {
  const { PROVIDER_ACTIONS } = await import("../mount");
  for (const a of PROVIDER_ACTIONS) {
    const r = await post(`/v1/panel/connections/providers/claude-code/${a}`, a === "start" ? { method: "nope" } : { code: "abc" });
    expect(r.text, a).not.toContain("no such route");
  }
});

test("a path that is no action stays 404", async () => {
  expect((await post("/v1/panel/connections/providers/claude-code/nope", {})).status).toBe(404);
});
