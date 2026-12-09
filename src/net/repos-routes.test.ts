import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fetchAsRoot } from "../../test/helpers";

delete process.env.AGENTNET_ADOPT; // the default: adopt and import are off
const { buildApp, makeFetch } = await import("../server");
{ const { Database } = await import("bun:sqlite"); const { useDatabase } = await import("../core/db"); useDatabase(new Database(":memory:")); (await import("./store"))._reset(); }
const f = await fetchAsRoot(makeFetch(buildApp()));
const call = (path: string, body?: unknown) => f(new Request(`http://x${path}`, { method: body === undefined ? "GET" : "POST", headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }));

test("adopt and import are not reachable by default", async () => {
  expect((await call("/v1/panel/adopt")).status).toBe(404);
  expect((await call("/v1/panel/agent-import")).status).toBe(404);
});

test("connect repo: the home folder and a plain folder are a 400 with a plain error; a repo is a 201 and is listed", async () => {
  const home = await call("/v1/panel/repos", { path: homedir() });
  expect(home.status).toBe(400);
  expect(JSON.stringify(await home.json())).toContain("home folder");
  const plain = mkdtempSync(join(tmpdir(), "plain-"));
  expect((await call("/v1/panel/repos", { path: plain })).status).toBe(400);
  const d = join(realpathSync(mkdtempSync(join(tmpdir(), "rr-"))), "shop"); mkdirSync(d);
  for (const a of [["init", "-q"], ["add", "."]]) { writeFileSync(join(d, "f"), "x"); spawnSync("git", ["-C", d, ...a]); }
  const ok = await call("/v1/panel/repos", { path: d });
  expect(ok.status, await ok.clone().text()).toBe(201);
  const list = (await (await call("/v1/panel/repos")).json()) as { repos: { path: string; team: string }[] };
  expect(list.repos.map((r) => r.path)).toContain(d);
  const team = list.repos.find((r) => r.path === d)!.team;
  expect((await call("/v1/panel/repos", { remove: team })).status).toBe(200);
});
