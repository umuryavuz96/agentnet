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

test("panel account list and removal reach the owner routes", async () => {
  const { accountDir } = await import("../../core/layout");
  const { mkdirSync, writeFileSync, rmSync, existsSync } = await import("node:fs");
  const { join } = await import("node:path");
  const oldBin = process.env.AGENTNET_CODEX_BIN; process.env.AGENTNET_CODEX_BIN = join(import.meta.dir, "fixtures", "fake-codex.sh");
  const dir = accountDir("codex", "panel-work"); mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, "auth.json"), "{}");
  const url = "http://x/v1/panel/connections/providers/codex/accounts";
  try {
    const list = await f(new Request(url, { headers: { authorization: `Bearer ${root}` } }), LOOP);
    expect(list.status).toBe(200);
    expect(((await list.json()) as { accounts: { id: string }[] }).accounts.map((a) => a.id)).toContain("panel-work");
    const removed = await f(new Request(`${url}/panel-work`, { method: "DELETE", headers: { authorization: `Bearer ${root}` } }), LOOP);
    expect(removed.status).toBe(200); expect(existsSync(dir)).toBe(false);
    const denied = await f(new Request(url), LOOP); expect(denied.status).toBe(401);
    const deniedDelete = await f(new Request(`${url}/panel-work`, { method: "DELETE" }), LOOP); expect(deniedDelete.status).toBe(401);
    const agent = (await import("../routes")).createAgent({ name: "panel-check", job: "test", by: "test" });
    const agentHeaders = { authorization: `Bearer ${agent.token}` };
    expect((await f(new Request(url, { headers: agentHeaders }), LOOP)).status).toBe(403);
    expect((await f(new Request(`${url}/panel-work`, { method: "DELETE", headers: agentHeaders }), LOOP)).status).toBe(403);
  } finally { if (oldBin === undefined) delete process.env.AGENTNET_CODEX_BIN; else process.env.AGENTNET_CODEX_BIN = oldBin; rmSync(dir, { recursive: true, force: true }); }
});

test("panel provider actions receive and validate the named account", async () => {
  for (const action of ["start", "code", "choice", "finish", "cancel", "disconnect"]) {
    const answer = await post(`/v1/panel/connections/providers/codex/${action}`, { account: "../invalid", code: "example", n: 1 });
    expect(answer.status, action).toBe(422);
    expect(answer.text, action).toContain("id must be");
  }
});
