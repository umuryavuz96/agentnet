// G1000 J1: agents/<type>/<name>/current. A new agent lands there; an old home is read first while it exists.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-hl-"));
const h = await import("../src/net/agentHome");
const was = process.env.AGENTNET_HOMES;
let t = "";
beforeEach(() => { t = realpathSync(mkdtempSync(join(tmpdir(), "an-hl-m-"))); process.env.AGENTNET_HOMES = join(t, "homes"); });
afterAll(() => { if (was === undefined) delete process.env.AGENTNET_HOMES; else process.env.AGENTNET_HOMES = was; });

test("the type: env_def first, then lead_type or soul, then the role of the name", () => {
  expect(h.typeOfAgent("backend-dev-3")).toBe("backend-dev");
  expect(h.typeOfAgent("backend-g3-x")).toBe("backend");
  expect(h.typeOfAgent("lahmacun-pt")).toBe("lahmacun-pt");
  expect(h.typeOfAgent("web-dev-9", { lead_type: "web-lead" })).toBe("web-lead");
  expect(h.typeOfAgent("web-dev-9", { soul: "verifier@v2" })).toBe("verifier");
  expect(h.typeOfAgent("web-dev-9", { lead_type: "x", env_def: JSON.stringify({ def: "/d", type: "kept" }) })).toBe("kept");
  expect(h.typeOfAgent("Bad Name!")).toBe("misc");
});
test("only an old home exists: agentHome answers the old folder", () => {
  mkdirSync(join(t, "homes", "backend-dev-3", "config"), { recursive: true });
  expect(h.agentHome("backend-dev-3")).toBe(join(t, "homes", "backend-dev-3")); expect(h.agentRoot("backend-dev-3")).toBe(join(t, "homes", "backend-dev-3"));
});
test("the new current exists: agentHome answers it", () => {
  mkdirSync(join(t, "homes", "backend-dev-3"), { recursive: true }); mkdirSync(join(t, "homes", "agents", "backend-dev", "backend-dev-3", "current"), { recursive: true });
  expect(h.agentHome("backend-dev-3")).toBe(join(t, "homes", "agents", "backend-dev", "backend-dev-3", "current")); expect(h.agentRoot("backend-dev-3")).toBe(join(t, "homes", "agents", "backend-dev", "backend-dev-3"));
});
test("a new agent gets agents/<type>/<name>/current with a session file; the names list holds old and new", () => {
  mkdirSync(join(t, "homes", "old-1"), { recursive: true });
  const p = h.makeHome("web-dev-9"); expect(p).toBe(join(t, "homes", "agents", "web-dev", "web-dev-9", "current")); expect(existsSync(p)).toBe(true);
  const s = JSON.parse(readFileSync(join(p, ".session.json"), "utf8")); expect(s.type).toBe("web-dev"); expect(s.conversation).toBeNull(); expect(typeof s.startedAt).toBe("string");
  expect(h.makeHome("web-dev-9")).toBe(p); expect(h.agentHome("web-dev-9")).toBe(p);
  expect(h.homeNames().sort()).toEqual(["old-1", "web-dev-9"]);
});
test("an old agent keeps its old folder at makeHome", () => {
  mkdirSync(join(t, "homes", "web-dev-2"), { recursive: true }); expect(h.makeHome("web-dev-2")).toBe(join(t, "homes", "web-dev-2")); expect(existsSync(join(t, "homes", "agents"))).toBe(false);
});
test("no file outside agentHome.ts joins homesDir() with a name", () => {
  const bad: string[] = [];
  const walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { const f = join(d, e.name); if (e.isDirectory()) walk(f); else if (/\.ts$/.test(e.name) && !/\.test\.ts$/.test(e.name) && relative(join(import.meta.dir, "../src"), f) !== "net/agentHome.ts" && /join\(\s*homesDir\(\)\s*,/.test(readFileSync(f, "utf8"))) bad.push(f); } };
  walk(join(import.meta.dir, "../src")); expect(bad).toEqual([]);
});

test("a temporary agent lives in agents/temp/<type>/<name>/current; a standing or kept-permanent one does not", () => {
  const T = { env_def: JSON.stringify({ def: "/d", temporary: true }) }, P = { env_def: JSON.stringify({ def: "/d", temporary: false }) };
  expect(h.isTemporary("web-dev-7", T)).toBe(true); expect(h.isTemporary("web-dev-7", P)).toBe(false); expect(h.isTemporary("web-dev-7", { standing: 1 })).toBe(false); expect(h.isTemporary("web-dev-7", { standing: 0 })).toBe(true);
  const p = h.makeHome("web-dev-7", T); expect(p).toBe(join(t, "homes", "agents", "temp", "web-dev", "web-dev-7", "current"));
  expect(JSON.parse(readFileSync(join(p, ".session.json"), "utf8")).temporary).toBe(true);
  expect(h.agentHome("web-dev-7")).toBe(p); expect(h.agentRoot("web-dev-7")).toBe(join(t, "homes", "agents", "temp", "web-dev", "web-dev-7")); expect(h.rotatable("web-dev-7")).toBe(true);
  const q = h.makeHome("web-dev-6", P); expect(q).toBe(join(t, "homes", "agents", "web-dev", "web-dev-6", "current"));
  expect(h.homeNames().sort()).toEqual(["web-dev-6", "web-dev-7"]);
});
test("a type called temp is not allowed to shadow the temp folder", () => { expect(h.typeOfAgent("temp-3")).toBe("misc"); });
test("an agent never moves between the two by itself: the folder that exists wins over the row", () => {
  const p = h.makeHome("web-dev-5", { env_def: JSON.stringify({ def: "/d", temporary: true }) });
  expect(h.agentHome("web-dev-5", { standing: 1 })).toBe(p);
});
