// The API and the command of the search, and the team in plan_spawn, through the real server.
import { afterAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Database } from "bun:sqlite";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fetchAsRoot, rootToken } from "../../test/helpers";
import { dir } from "../core/config";
import { useDatabase } from "../core/db";
import * as rt from "../net/routes";
import * as st from "../net/store";
import { buildApp, makeFetch } from "../server";
import { checkPack, packsDir } from "./load";
import { matchCmd } from "./matchCli";

const EXAMPLE = join(import.meta.dir, "../../examples/packs/web-feature"), LIST = join(dir("config"), "pack-repos.json"), plain = makeFetch(buildApp()), root = await fetchAsRoot(plain);
const req = (method: string, path: string, headers: Record<string, string> = {}) => new Request(`http://x/v1/panel${path}`, { method, headers: { "content-type": "application/json", ...headers } });
const call = async (method: string, path: string) => { const r = await root(req(method, path)); return { status: r.status, body: await r.json() as Record<string, any> }; };
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: plain });
let token = "";
const clean = () => { rmSync(packsDir(), { recursive: true, force: true }); rmSync(LIST, { force: true }); };
afterAll(() => { server.stop(true); clean(); });
beforeEach(() => {
  useDatabase(new Database(":memory:")); st._reset(); clean();
  rt.createAgent({ name: "root", job: "Director", by: "test" }); token = rt.createAgent({ name: "web-dev-1", boss: "root", job: "t", by: "test" }).token;
  const at = join(packsDir(), "web-feature"); mkdirSync(packsDir(), { recursive: true }); cpSync(EXAMPLE, at, { recursive: true });
  const c = checkPack(at); if (!c.ok) throw new Error("bad example");
  writeFileSync(`${at}.json`, JSON.stringify({ name: "web-feature", version: "1.0.0", source: EXAMPLE, commit: null, digest: c.pack.digest, hooks_ok: false, accepted_at: 1 }));
  mkdirSync(dir("config"), { recursive: true }); writeFileSync(LIST, JSON.stringify(["/nonexistent/pack"]));
});

describe("/v1/panel/packs/find and /refresh", () => {
  test("refresh, then find", async () => {
    const r = await call("POST", "/packs/refresh"); expect(r.status).toBe(200); expect(r.body).toEqual({ read: 0, errors: [{ source: "/nonexistent/pack", error: "there is no folder /nonexistent/pack" }] });
    const f = await call("GET", "/packs/find?q=web%20page"); expect(f.status).toBe(200); expect(f.body).toMatchObject({ packs: [{ card: { name: "web-feature", installed: true } }], errors: r.body.errors });
    expect((await call("GET", "/packs/find?q=gardening")).body.packs).toEqual([]);
  });
  test("find needs a text", async () => { for (const q of ["", "?q=", "?q=%20"]) { const r = await call("GET", `/packs/find${q}`); expect(r.status).toBe(422); expect(r.body.field).toBe("q"); } });
  test("an agent cannot refresh", async () => { expect((await plain(req("POST", "/packs/refresh", { authorization: `Bearer ${token}` }))).status).toBe(403); expect((await plain(req("POST", "/packs/refresh"))).status).toBe(401); });
});

describe("agentnet team find and refresh", () => {
  const cli = async (word: "find" | "refresh", ...args: string[]) => {
    const out: string[] = [], log = spyOn(console, "log").mockImplementation((...x) => { out.push(x.join(" ")); }), err = spyOn(console, "error").mockImplementation((...x) => { out.push(x.join(" ")); });
    try { const code = await matchCmd(word, args, { panel: `http://127.0.0.1:${server.port}/api/v1/agentnet-panel`, headers: { "content-type": "application/json", authorization: `Bearer ${await rootToken()}` } }); return { code, out: out.join("\n") }; }
    finally { log.mockRestore(); err.mockRestore(); }
  };
  test("find shows the pack, why it fits and what to type next", async () => {
    const r = await cli("find", "a form on a web page"); expect(r.code).toBe(0);
    for (const s of ["web-feature 1.0.0", "installed", EXAMPLE, "Builds one small feature", '"form", "web", "page"', "/nonexistent/pack"]) expect(r.out).toContain(s);
    expect((await cli("find", "gardening")).out).toContain("no pack fits");
  });
  test("refresh says what it read and what it could not read", async () => { const r = await cli("refresh"); expect(r.code).toBe(0); expect(r.out).toContain("0 packs read"); expect(r.out).toContain("there is no folder /nonexistent/pack"); });
  test("a text of a stranger draws no line of its own", async () => { writeFileSync(LIST, JSON.stringify(["/none\n\u001b[31mred"])); const r = await cli("refresh"); expect(r.out).not.toContain("\u001b"); expect(r.out).not.toContain("/none\n"); });
  test("a wrong call says how to use it", async () => { expect((await cli("find")).code).toBe(2); expect((await cli("find", "a", "b")).code).toBe(2); expect((await cli("refresh", "x")).code).toBe(2); });
});
