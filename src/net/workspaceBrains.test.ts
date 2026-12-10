import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { locationBrainsDir } from "./locations";
import { acceptBrains, scanRepo } from "./workspaceBrains";

const tmp = () => mkdtempSync(join(tmpdir(), "an-wsb-"));
const w = (f: string, t: string) => { mkdirSync(join(f, ".."), { recursive: true }); writeFileSync(f, t); };
const repo = () => {
  const r = join(tmp(), "shop"); mkdirSync(r);
  w(join(r, ".claude/agents/api-helper.md"), `---\nname: API Helper\ndescription: Builds the API\ntools: Read, Edit\nmodel: sonnet\n---\nYou build the API.\n`);
  w(join(r, ".claude/agents/reviewer.md"), "No frontmatter, a review agent.\n");
  w(join(r, "AGENTS.md"), "# Rules\nRun bun test.\n");
  w(join(r, "packages/web/.claude/agents/ui.md"), `---\ndescription: UI work\n---\nBuild UI.\n`);
  w(join(r, "packages/web/AGENTS.md"), "Web rules\n");
  w(join(r, "node_modules/x/.claude/agents/bad.md"), "skip me\n");
  w(join(r, ".git/x/AGENTS.md"), "skip me\n");
  w(join(r, "dist/AGENTS.md"), "skip me\n");
  w(join(r, "a/b/c/d/e/.claude/agents/deep.md"), "too deep\n");
  return r;
};

test("scanRepo finds agent files and AGENTS.md, skips junk folders and deep ones, and writes nothing", () => {
  const r = repo(), before = JSON.stringify(readdirSync(r, { recursive: true }));
  const ps = scanRepo(r, "shop");
  expect(ps.map((p) => p.name).sort()).toEqual(["api-helper", "reviewer", "shop-agents", "shop-packages-web-agents", "ui"]);
  const api = ps.find((p) => p.name === "api-helper")!;
  expect([api.kind, api.file, api.description]).toEqual(["agent-file", ".claude/agents/api-helper.md", "Builds the API"]);
  expect(ps.find((p) => p.name === "shop-agents")!.kind).toBe("agents-md");
  expect(JSON.stringify(readdirSync(r, { recursive: true }))).toBe(before);
});

test("a symlinked agent file and a file over 200 KB are skipped; a name clash gets a suffix", () => {
  const r = repo(), out = join(tmp(), "outside.md"); writeFileSync(out, "secret\n");
  symlinkSync(out, join(r, ".claude/agents/link.md"));
  w(join(r, ".claude/agents/big.md"), "x".repeat(300_000));
  w(join(r, "packages/web/.claude/agents/reviewer.md"), "Another reviewer\n");
  const names = scanRepo(r, "shop").map((p) => p.name);
  expect(names).not.toContain("link"); expect(names).not.toContain("big");
  expect(names).toContain("reviewer"); expect(names).toContain("reviewer-2");
});

test("acceptBrains writes only the accepted ids, only into the repo's location list, never over an existing brain", () => {
  const r = repo(), ps = scanRepo(r, "shop"), before = JSON.stringify(readdirSync(r, { recursive: true })), dir = locationBrainsDir(r);
  const res = acceptBrains(ps, [ps.find((p) => p.name === "api-helper")!.id, ps.find((p) => p.name === "shop-agents")!.id, "nope"], "2026-12-10");
  expect(res.written.sort()).toEqual(["api-helper", "shop-agents"]); expect(res.skipped).toEqual([{ id: "nope", why: "not in the scan" }]);
  const t = readFileSync(join(dir, "api-helper.md"), "utf8");
  expect(t).toStartWith("---\nname: api-helper\n"); expect(t).toContain("version: 1"); expect(t).toContain("You build the API."); expect(t).toContain(r);
  expect(t).not.toContain("tools:");
  expect(readdirSync(dir).sort()).toEqual(["api-helper.md", "shop-agents.md"]);
  expect(JSON.stringify(readdirSync(r, { recursive: true }))).toBe(before);
  writeFileSync(join(dir, "api-helper.md"), "mine");
  const again = acceptBrains(ps, [ps.find((p) => p.name === "api-helper")!.id]);
  expect(again.written).toEqual([]); expect(again.skipped[0]!.why).toContain("already"); expect(readFileSync(join(dir, "api-helper.md"), "utf8")).toBe("mine");
  expect(existsSync(join(dir, "reviewer.md"))).toBe(false);
});
