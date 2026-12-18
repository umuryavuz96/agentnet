// The desktop app and the server are released together but updated apart: the last released app must work on this
// server, and this app on the last released server (AGENT-1321). The contract of the last release is
// spec/desktop-contract.json (written into each release commit); scripts/desktop-contract.mjs reads this tree's.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildApp, makeFetch } from "../src/server";
import { toLegacy } from "../src/net/mount";
import { fetchAsRoot } from "./helpers";
// @ts-expect-error a plain Node script, no types
import { SNAPSHOT, breaks, contractOf, pathsInCode } from "../scripts/desktop-contract.mjs";

const REPO = join(import.meta.dir, "..");
type Call = { method: string; path: string; reads: string[]; optional?: boolean };
type Contract = { release: string; app: { clientApi: number; bridge: string[]; calls: Call[] }; server: { minClientApi: number; pageNeeds: string[] } };
const last = JSON.parse(readFileSync(join(REPO, SNAPSHOT), "utf8")) as Contract, now = contractOf(REPO) as Contract;
const copy = (c: Contract) => JSON.parse(JSON.stringify(c)) as Contract;

test("this tree fits the last release both ways", () => {
  expect(breaks(now, last)).toEqual([]);
});

test("the list of calls is the code's: every server path written in desktop/src is in contract.js, and no other", () => {
  expect([...new Set(now.app.calls.map((c) => c.path))].sort()).toEqual(pathsInCode(REPO));
});

test("the page needs only bridge members this app offers", () => {
  for (const m of now.server.pageNeeds) expect(now.app.bridge).toContain(m);
});

test("a break is seen in each direction, and raising minClientApi is the one way to make the first kind", () => {
  // the page starts to use a member without a guard
  const page = copy(now), old = copy(last); page.server.pageNeeds.push("update.state"); old.app.bridge = old.app.bridge.filter((m) => m !== "update.state");
  expect(breaks(page, old).join("\n")).toContain("the page needs agentnetDesktop.update.state");
  page.server.minClientApi = old.app.clientApi + 1;
  expect(breaks(page, old)).toEqual([]);
  // a field the released app reads goes away, then its whole route
  const field = copy(now), fresh = copy(last);
  field.app.calls.find((c) => c.path === "/v1/pair/start")!.reads = ["device_code"];
  expect(breaks(field, fresh).join("\n")).toContain('reads "user_code" of POST /v1/pair/start');
  field.app.calls = field.app.calls.filter((c) => c.path !== "/v1/panel/checks");
  expect(breaks(field, fresh).join("\n")).toContain("sends GET /v1/panel/checks, which is gone");
  // the other way round: this app drops a member the released page needs, or sends a new request
  const app = copy(now); app.app.bridge = app.app.bridge.filter((m) => m !== "service.status"); app.app.calls.push({ method: "GET", path: "/v1/new", reads: [] });
  const found = breaks(app, fresh).join("\n");
  expect(found).toContain("page needs agentnetDesktop.service.status, which this app no longer has");
  expect(found).toContain("this app sends GET /v1/new");
  app.app.calls.at(-1)!.optional = true;
  expect(breaks(app, fresh).join("\n")).not.toContain("/v1/new");
});

test("this server has every route the last released app asks for, and answers the fields it reads", async () => {
  const app = buildApp(), ask = await fetchAsRoot(makeFetch(app));
  const routes = app.routes.filter((r) => !r.path.includes("*"));
  const has = (method: string, path: string) => { const real = path.replace(/:id\b/g, "1").replace(/:[A-Za-z]+/g, "a1"), p = toLegacy(real) ?? real; return routes.some((r) => r.method === method && new RegExp(`^${r.path.replace(/:[A-Za-z]+/g, "[^/]+")}$`).test(p)); };
  for (const c of last.app.calls) {
    expect(`${c.method} ${c.path} ${has(c.method, c.path)}`).toBe(`${c.method} ${c.path} true`);
    if (c.method !== "GET" || !c.reads.length) continue;
    const res = await ask(new Request(`http://127.0.0.1${c.path}`)), body = (await res.json()) as Record<string, unknown>;
    expect(res.status).toBe(200);
    for (const f of c.reads) expect(`${c.path} ${f} ${f in body}`).toBe(`${c.path} ${f} true`);
  }
});
