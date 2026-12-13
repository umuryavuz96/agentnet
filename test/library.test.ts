import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LOOP, fetchAsRoot } from "./helpers";

// Library: the account's skills (read from the Claude folders) and prompts (stored in the agentnet DB, {name} blanks).
const home = mkdtempSync(join(tmpdir(), "an-lib-"));
process.env.AGENTNET_HOME = home;
process.env.AGENTNET_CLAUDE_DIR = join(home, "claude");
const skill = (dir: string, name: string, desc: string | null) => {
  mkdirSync(join(dir, name), { recursive: true });
  writeFileSync(join(dir, name, "SKILL.md"), `---\nname: ${name}\n${desc == null ? "" : `description: ${JSON.stringify(desc)}\n`}---\n# ${name}\n`);
};
const mine = join(home, "claude", "skills");
skill(mine, "tdd", "Test-driven development: red, green, refactor.");
skill(mine, "review-animations", "Review animation code before it ships");
mkdirSync(join(mine, "not-a-skill"), { recursive: true }); // no SKILL.md: not counted
writeFileSync(join(mine, "NOTE.md"), "x"); // a file: not counted
const plug = join(home, "plugcache", "p1");
skill(join(plug, "skills"), "code-review", "Review the current diff");
mkdirSync(join(home, "claude", "plugins"), { recursive: true });
writeFileSync(join(home, "claude", "plugins", "installed_plugins.json"), JSON.stringify({ version: 2, plugins: { "tools@market": [{ scope: "user", installPath: plug }] } }));

const { fieldsOf, fill, listSkills, handleOf } = await import("../src/net/library");
const { buildApp, makeFetch } = await import("../src/server");
{ const { Database } = await import("bun:sqlite"); const { useDatabase } = await import("../src/core/db"); useDatabase(new Database(":memory:")); (await import("../src/net/store"))._reset(); }
const f = await fetchAsRoot(makeFetch(buildApp()));
const call = (path: string, method = "GET", body?: unknown) => f(new Request(`http://x${path}`, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }), LOOP);

test("skills: one per folder with a SKILL.md, from the account folder and the plugins; frontmatter only", () => {
  const s = listSkills();
  expect(s.map((x) => `${x.source}:${x.name}`).sort()).toEqual(["mine:review-animations", "mine:tdd", "plugin:code-review"]);
  expect(s.find((x) => x.name === "tdd")).toMatchObject({ description: "Test-driven development: red, green, refactor.", plugin: null });
  expect(s.find((x) => x.name === "code-review")?.plugin).toBe("tools");
});

test("fields: {name}, {name=default}, in order, once each", () => {
  expect(fieldsOf("Review {pr} with {focus}. Under {limit=200} words, {tone=plain}. Again {pr}.").map((f) => [f.name, f.def, f.kind])).toEqual([
    ["pr", null, "text"], ["focus", null, "text"], ["limit", "200", "text"], ["tone", "plain", "text"]]);
  expect(fieldsOf("no blanks, {} and { x } stay text")).toEqual([]);
});

test("fill: given values, else the default, else the open blank stays {name}", () => {
  expect(fill("A {pr} B {limit=200} C {focus}", { pr: "412" })).toBe("A 412 B 200 C {focus}");
  expect(fill("A {pr}", { pr: "" })).toBe("A {pr}");
});

test("handle: lowercase letters, digits, dashes", () => { expect(handleOf("Review a pull request!")).toBe("review-a-pull-request"); });

test("prompts: create, list with the skills, update, use counter, delete; bad input refused", async () => {
  expect((await call("/v1/panel/library/prompts", "POST", { name: "", text: "x" })).status).toBe(400);
  expect((await call("/v1/panel/library/prompts", "POST", { name: "Review a pull request", text: "Review {pr} with {focus}.", category: "Review" })).status).toBe(201);
  expect((await call("/v1/panel/library/prompts", "POST", { name: "Review a pull request", text: "dup" })).status).toBe(409);
  const l = await (await call("/v1/panel/library")).json() as { skills: unknown[]; prompts: { id: number; name: string; handle: string; fields: { name: string }[]; uses: number }[] };
  expect(l.skills.length).toBe(3);
  expect(l.prompts).toHaveLength(1);
  expect(l.prompts[0]).toMatchObject({ name: "Review a pull request", handle: "review-a-pull-request", uses: 0 });
  expect(l.prompts[0]!.fields.map((x) => x.name)).toEqual(["pr", "focus"]);
  const id = l.prompts[0]!.id;
  expect((await call(`/v1/panel/library/prompts/${id}`, "PUT", { text: "New {a}" })).status).toBe(200);
  expect((await call(`/v1/panel/library/prompts/${id}/use`, "POST")).status).toBe(200);
  const l2 = await (await call("/v1/panel/library")).json() as { prompts: { text: string; uses: number }[] };
  expect(l2.prompts[0]).toMatchObject({ text: "New {a}", uses: 1 });
  expect((await call(`/v1/panel/library/prompts/${id}`, "DELETE")).status).toBe(200);
  expect(((await (await call("/v1/panel/library")).json()) as { prompts: unknown[] }).prompts).toHaveLength(0);
  expect((await call(`/v1/panel/library/prompts/${id}`, "DELETE")).status).toBe(404);
});

test("field kinds: choice with options, number, help text; meta of a name not in the text is dropped", async () => {
  const body = { name: "Kinds", text: "Look at {focus}, {limit=200} and {tone=plain}.", fieldMeta: {
    focus: { kind: "choice", options: ["security", "speed", " ", "readability"], help: "Pick one, or type your own." },
    limit: { kind: "number" }, ghost: { kind: "number" }, tone: { kind: "bogus" } } };
  const r = await call("/v1/panel/library/prompts", "POST", body);
  expect(r.status).toBe(201);
  const p = await r.json() as { id: number; fields: Record<string, unknown>[] };
  expect(p.fields).toEqual([
    { name: "focus", def: null, kind: "choice", options: ["security", "speed", "readability"], help: "Pick one, or type your own." },
    { name: "limit", def: "200", kind: "number", options: [], help: "" },
    { name: "tone", def: "plain", kind: "text", options: [], help: "" }]);
  const again = await (await call("/v1/panel/library")).json() as { prompts: { name: string; fields: { kind: string }[] }[] };
  expect(again.prompts.find((x) => x.name === "Kinds")!.fields.map((x) => x.kind)).toEqual(["choice", "number", "text"]);
  expect((await call(`/v1/panel/library/prompts/${p.id}`, "PUT", { text: "Only {limit}" })).status).toBe(200); // meta stays for names still in the text
  const up = await (await call("/v1/panel/library")).json() as { prompts: { name: string; fields: { kind: string }[] }[] };
  expect(up.prompts.find((x) => x.name === "Kinds")!.fields.map((x) => x.kind)).toEqual(["number"]);
});

test("uses: each use stores who, when and the values; the card lists the last three, newest first", async () => {
  const id = ((await (await call("/v1/panel/library/prompts", "POST", { name: "Uses", text: "A {pr} B {focus}" })).json()) as { id: number }).id;
  for (const [n, who] of [[1, "root"], [2, "web-dev-1"], [3, "root"], [4, "designer"]] as const)
    expect((await call(`/v1/panel/library/prompts/${id}/use`, "POST", { who, values: { pr: String(n), focus: n === 4 ? "" : "x" } })).status).toBe(200);
  const p = ((await (await call("/v1/panel/library")).json()) as { prompts: { name: string; uses: number; last_uses: { who: string; at: number; values: Record<string, string> }[] }[] }).prompts.find((x) => x.name === "Uses")!;
  expect(p.uses).toBe(4);
  expect(p.last_uses.map((u) => u.who)).toEqual(["designer", "root", "web-dev-1"]);
  expect(p.last_uses[0]!.values).toEqual({ pr: "4" }); // an empty value is not stored
  expect(typeof p.last_uses[0]!.at).toBe("number");
  expect((await call(`/v1/panel/library/prompts/${id}/use`, "POST")).status).toBe(200); // no body: who root, no values
  expect((await call(`/v1/panel/library/prompts/${id}`, "DELETE")).status).toBe(200);
});

test("import skills: a project folder adds its .claude/skills as source project; bad folders are refused", async () => {
  const proj = join(home, "work", "agentnet-web");
  skill(join(proj, ".claude", "skills"), "design-board", "Check a board against the rules");
  expect((await call("/v1/panel/library/sources", "POST", { path: join(home, "nope") })).status).toBe(400);
  expect((await call("/v1/panel/library/sources", "POST", { path: "relative/x" })).status).toBe(400);
  mkdirSync(join(home, "work", "empty"), { recursive: true });
  expect((await call("/v1/panel/library/sources", "POST", { path: join(home, "work", "empty") })).status).toBe(400);
  const r = await call("/v1/panel/library/sources", "POST", { path: proj });
  expect(r.status).toBe(201);
  expect(await r.json()).toMatchObject({ name: "agentnet-web", count: 1 });
  expect((await call("/v1/panel/library/sources", "POST", { path: proj })).status).toBe(201); // twice: still one source
  const l = await (await call("/v1/panel/library")).json() as { skills: { name: string; source: string; plugin: string | null }[] };
  expect(l.skills.filter((s) => s.source === "project")).toEqual([expect.objectContaining({ name: "design-board", plugin: "agentnet-web" })]);
});

test("the next database opens when its prompt table has the meta column already (a test's file, a copy after a migration)", async () => {
  const { Database } = await import("bun:sqlite"), { useDatabase } = await import("../src/core/db"), { listPrompts } = await import("../src/net/library");
  listPrompts(); // the library's tables are known now, registered on a fresh database
  const had = new Database(":memory:");
  had.run(`CREATE TABLE library_prompts (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, handle TEXT NOT NULL UNIQUE, category TEXT NOT NULL DEFAULT '',
    text TEXT NOT NULL, created INTEGER NOT NULL, edited INTEGER NOT NULL, uses INTEGER NOT NULL DEFAULT 0, used_at INTEGER, meta TEXT NOT NULL DEFAULT '{}')`);
  try {
    expect(() => useDatabase(had)).not.toThrow();
    expect((had.query("PRAGMA table_info(library_prompts)").all() as { name: string }[]).filter((c) => c.name === "meta")).toHaveLength(1);
    const fresh = new Database(":memory:"); useDatabase(fresh); // a fresh database gets the column too
    expect((fresh.query("PRAGMA table_info(library_prompts)").all() as { name: string }[]).some((c) => c.name === "meta")).toBe(true);
  } finally { useDatabase(new Database(":memory:")); (await import("../src/net/store"))._reset(); }
});

test("one frontmatter reader: a folded or block description gives its text, also when the YAML does not parse", async () => {
  const { skillFrontmatter } = await import("../src/net/library");
  const fm = (head: string) => skillFrontmatter(`---\nname: x\n${head}---\nbody\n`).description;
  expect(fm("description: >\n  Pony tails for\n  long hair.\n")).toBe("Pony tails for long hair.");
  expect(fm("description: >-\n  Folded, no end line.\n")).toBe("Folded, no end line.");
  expect(fm("description: |\n  Line one.\n  Line two.\n")).toBe("Line one. Line two.");
  expect(fm("description: Plain text\n")).toBe("Plain text");
  // a bare colon in another field: the YAML does not parse, and the line reader reads the block too
  expect(skillFrontmatter("---\nname: x\nwhen: use it: now\ndescription: >\n  Pony tails for\n  long hair.\nversion: 1\n---\n")).toEqual({ name: "x", when: "use it: now", description: "Pony tails for long hair.", version: "1" });
  expect(skillFrontmatter("---\nname: x\nwhen: a: b\ndescription: |-\n  One.\n\n  Two.\n---\n").description).toBe("One. Two.");
});
