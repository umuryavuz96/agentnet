import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codeGraph, codeSource } from "./code";
import { sourceIO } from "./index";

const fx = join(import.meta.dir, "../../../test/fixtures/code");
const io = sourceIO(codeSource);
let dir = "";
const git = (...a: string[]) => {
  const p = Bun.spawnSync(["git", ...a], { cwd: dir, env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
  if (p.exitCode !== 0) throw new Error(p.stderr.toString());
  return p.stdout.toString().trim();
};
const edit = (file: string, from: string, to: string) => { const p = join(dir, file); writeFileSync(p, readFileSync(p, "utf8").replace(from, to)); };
const names = (g: { nodes: { name: string }[] }) => g.nodes.map((n) => n.name).sort();

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "code-graph-"));
  cpSync(join(fx, "ts"), join(dir, "src"), { recursive: true });
  cpSync(join(fx, "swift"), join(dir, "app"), { recursive: true });
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("commit", "-q", "-m", "base");
  git("checkout", "-q", "-b", "feat");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("codeGraph", () => {
  test("a branch with no changes against main: nothing to show", async () => {
    const g = await codeGraph({ project: dir }, io);
    expect(g.version).toBe(git("rev-parse", "HEAD"));
    expect(g.nodes).toEqual([]);
  });

  test("a compare point that does not exist: the whole repo, both languages", async () => {
    const g = await codeGraph({ project: dir, base: "no-such-ref" }, io);
    expect(names(g)).toEqual(["Cache", "Cart", "Item", "Pricing", "Row", "Store", "Tax", "build", "checkout", "run"]);
    expect(g.nodes.every((n) => n.state === undefined)).toBe(true);
  });

  test("typescript: changed types plus one level of neighbours, with lines added and removed", async () => {
    edit("src/store.ts", "touch(r: Row) { return r.id; }", "touch(r: Row) { return r.id + 1; }");
    git("commit", "-qam", "change cache");
    const g = await codeGraph({ project: dir }, io);
    const by = (l: string) => g.nodes.find((n) => n.name === l);
    expect(by("Cache")).toMatchObject({ state: "changed", added: 1, removed: 1 });
    expect(by("Store")?.state).toBe("neighbour");
    expect(by("Row")?.state).toBe("neighbour");   // touch(r: Row) names it
    expect(names(g)).toEqual(["Cache", "Row", "Store"]);
    expect(g.edges.map((e) => e.label).sort()).toEqual(["Cache>Row", "Store>Cache", "Store>Row"]);
  });

  test("swift through the same core: a new type is new, its callers are changed", async () => {
    edit("app/Shop.swift", "struct Tax { func rate() -> Int { 1 } }", "struct Tax { func rate() -> Int { Fee().cents() } }\nstruct Fee {\n    func cents() -> Int { 1 }\n}");
    git("commit", "-qam", "fee");
    const g = await codeGraph({ project: dir }, io);
    const by = (l: string) => g.nodes.find((n) => n.name === l);
    expect(by("Fee")).toMatchObject({ state: "new", added: 3, file: "app/Shop.swift" });
    expect(by("Tax")?.state).toBe("changed");
    expect(by("Cart")?.state).toBe("neighbour");
    expect(g.edges.some((e) => e.label === "Tax>Fee")).toBe(true);
  });

  test("every changed type of the diff is in the graph (0 missing)", async () => {
    const g = await codeGraph({ project: dir }, io);
    const changed = g.nodes.filter((n) => n.state === "changed" || n.state === "new").map((n) => n.name).sort();
    expect(changed).toEqual(["Cache", "Fee", "Tax"]);
  });

  test("after a new commit the graph is rebuilt from the code; an agent's claim is not an input", async () => {
    const before = await codeGraph({ project: dir }, io);
    const claimed = await codeGraph({ project: dir, ...({ claim: "I added Logger and removed Cache" } as object) }, io);
    expect(claimed).toEqual(before);
    edit("src/store.ts", "export function build", "export class Logger { log(s: Store) { return s; } }\nexport function build");
    git("commit", "-qam", "logger");
    const after = await codeGraph({ project: dir }, io);
    expect(after.version).not.toBe(before.version);
    expect(after.nodes.find((n) => n.name === "Logger")?.state).toBe("new");
  });

  test("the source gives the Code tab only for a git folder", () => {
    expect(codeSource.detect!(dir, {})).toBe(true);
    expect(codeSource.detect!(tmpdir(), {})).toBe(false);
    expect(codeSource.refKinds?.map((k) => k.id)).toEqual(["code-node"]);
  });
});
