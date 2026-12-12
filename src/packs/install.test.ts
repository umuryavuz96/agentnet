// Part "install" (contract part 6): add, list and remove a pack from a local git repository, through the real server and the real command.
import { afterAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Database } from "bun:sqlite";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fetchAsRoot, rootToken } from "../../test/helpers";
import { db, useDatabase } from "../core/db";
import * as rt from "../net/routes";
import * as st from "../net/store";
import { buildApp, makeFetch } from "../server";
import { _resetFlows, _setStarter, startRun } from "./flows";
import { installCmd } from "./installCli";
import { installedPack, packFiles, packOf, packsDir } from "./load";
import { git } from "./source";

const EXAMPLE = join(import.meta.dir, "../../examples/packs/web-feature"), PACK = "web-feature", tmp = mkdtempSync(join(tmpdir(), "pack-install-"));
const agents = join(tmp, "agents"), SOURCE = "https://packs.example.test/team.git";
// The test address leads to a local repository, so nothing goes to the network.
const before = { GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL, AGENTNET_AGENTS_DIR: process.env.AGENTNET_AGENTS_DIR };
writeFileSync(join(tmp, "gitconfig"), `[url "file://${tmp}/"]\n\tinsteadOf = https://packs.example.test/\n`);
process.env.GIT_CONFIG_GLOBAL = join(tmp, "gitconfig"); process.env.AGENTNET_AGENTS_DIR = agents; git.protocols = "https:ssh:file";

const put = (dir: string, file: string, text: string, mode = 0o644) => { const f = join(dir, file); mkdirSync(join(f, ".."), { recursive: true }); writeFileSync(f, text); chmodSync(f, mode); };
const sh = (repo: string, ...a: string[]) => { const r = Bun.spawnSync(["git", "-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com", ...a]); if (r.exitCode) throw new Error(r.stderr.toString()); return r.stdout.toString().trim(); };
const commit = (repo: string) => { sh(repo, "add", "-A"); sh(repo, "commit", "-qm", "x"); return sh(repo, "rev-parse", "HEAD"); };
/** A repository with the example pack. */
const repository = (name: string, change: (dir: string) => void = () => {}) => { const r = join(tmp, name); rmSync(r, { recursive: true, force: true }); cpSync(EXAMPLE, r, { recursive: true }); change(r); sh(r, "init", "-q"); commit(r); return r; };
const HOOKS = { PostToolUse: [{ matcher: "Edit", hooks: [{ type: "command", command: "$LIBRARY/hooks/format.sh" }] }] };
/** The example pack with a server, a skill with a script, a hook, and a need that is not here. */
const full = (dir: string) => {
  put(dir, "library/servers.json", JSON.stringify({ shots: { command: "npx", args: ["-y", "some-server"] } }));
  put(dir, "library/skills/forms/SKILL.md", "---\nname: forms\ndescription: How to make a form.\n---\nUse a label for each field.\n"); put(dir, "library/skills/forms/check.sh", "#!/bin/sh\nexit 0\n", 0o755);
  put(dir, "library/hooks/format.sh", "#!/bin/sh\nexit 0\n", 0o755);
  put(dir, "types/builder/setup.json", JSON.stringify({ servers: ["shots", "tickets"], skills: ["forms"], hooks: HOOKS }));
  put(dir, ".github/build.yml", "not part of the pack\n"); put(dir, "package.json", "{}");
};

const plain = makeFetch(buildApp()), root = await fetchAsRoot(plain), server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: plain, idleTimeout: 0 });
const req = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://x/v1/panel${path}`, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
const answer = async (r: Response) => ({ status: r.status, body: await r.json() as Record<string, any> });
const call = async (method: string, path: string, body?: unknown) => answer(await root(req(method, path, body)));
const check = (source = SOURCE) => call("POST", "/packs/check", { source });
const add = async (source = SOURCE, hooks = false) => call("POST", "/packs", { source, hooks, digest: (await check(source)).body.pack.digest });
const copies = () => readdirSync(tmpdir()).filter((f) => f.startsWith("agentnet-pack-"));
const left = () => (existsSync(packsDir()) ? readdirSync(packsDir()).sort() : []);
/** The command as a person uses it. `answers`: what they type; null = there is no terminal. */
const cli = async (word: "add" | "list" | "remove", args: string[], answers: string[] | null = []) => {
  const out: string[] = [], asked: string[] = [], say = (...x: unknown[]) => { out.push(x.join(" ")); };
  const log = spyOn(console, "log").mockImplementation(say), err = spyOn(console, "error").mockImplementation(say);
  try {
    const code = await installCmd(word, args, { panel: `http://127.0.0.1:${server.port}/api/v1/agentnet-panel`, headers: { "content-type": "application/json", authorization: `Bearer ${await rootToken()}` } },
      { tty: answers !== null, ask: (q) => { asked.push(q); return answers?.shift() ?? null; } });
    return { code, out: out.join("\n"), asked };
  } finally { log.mockRestore(); err.mockRestore(); }
};

let repo = "", worker = "", director = "";
beforeEach(() => {
  _resetFlows(); useDatabase(new Database(":memory:")); st._reset(); _setStarter(() => new Promise(() => {}));
  director = rt.createAgent({ name: "root", job: "t", by: "test", standing: true, director: true }).token; worker = rt.createAgent({ name: "web-dev-1", boss: "root", job: "t", by: "test" }).token;
  for (const d of [packsDir(), agents]) rmSync(d, { recursive: true, force: true });
  repo = repository("team.git");
});
afterAll(() => {
  server.stop(true); _resetFlows(); git.protocols = "https:ssh";
  for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  for (const d of [packsDir(), tmp]) rmSync(d, { recursive: true, force: true });
});

describe("/v1/panel/packs", () => {
  test("check, add, list, remove with the example pack", async () => {
    const c = await check(); expect(c.status).toBe(200); expect(c.body).toMatchObject({ missing: [], installed: null, refused: null, commit: sh(repo, "rev-parse", "HEAD"), pack: { name: PACK, version: "1.0.0" } });
    expect(c.body.pack.dir).toBeUndefined(); expect(left()).toEqual([]);
    const a = await call("POST", "/packs", { source: SOURCE, digest: c.body.pack.digest, hooks: false }); expect(a.status).toBe(201);
    expect(left()).toEqual([PACK, `${PACK}.json`]); expect(statSync(join(packsDir(), `${PACK}.json`)).mode & 0o777).toBe(0o600);
    expect(installedPack(PACK)).toMatchObject({ changed: false, record: { name: PACK, version: "1.0.0", source: SOURCE, commit: c.body.commit, digest: c.body.pack.digest, hooks_ok: false } });
    const l = await call("GET", "/packs"); expect(l.status).toBe(200);
    expect(l.body.packs).toEqual([{ name: PACK, version: "1.0.0", description: c.body.pack.description, good_at: c.body.pack.good_at, flows: ["build"], needs: c.body.pack.needs, source: SOURCE, installed: true,
      brings: c.body.pack.brings, hooks_ok: false, changed: false, missing: [], commit: c.body.commit, accepted_at: expect.any(Number) }]);
    expect(a.body.pack).toEqual(l.body.packs[0]); expect((await check()).body.installed).toBe("1.0.0");
    expect((await call("DELETE", `/packs/${PACK}`)).status).toBe(200); expect(left()).toEqual([]); expect((await call("GET", "/packs")).body.packs).toEqual([]);
    expect((await call("DELETE", `/packs/${PACK}`)).status).toBe(404); expect(copies()).toEqual([]);
  });
  test("exactly the files of the pack are copied, and a hook and a script stay executable", async () => {
    repository("team.git", full); expect((await add()).status).toBe(201);
    const files = (readdirSync(join(packsDir(), PACK), { recursive: true, withFileTypes: true })).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name).slice(join(packsDir(), PACK).length + 1)).sort();
    expect(files).toEqual(packFiles(repo)); expect(files).not.toContain("package.json"); expect(installedPack(PACK)!.changed).toBe(false);
    expect(statSync(join(packsDir(), PACK, "library/hooks/format.sh")).mode & 0o111).toBeGreaterThan(0);
  });
  test("hooks stay off without the second yes", async () => {
    repository("team.git", full); const setup = join(packsDir(), PACK, "types/builder/setup.json");
    await add(); expect(packOf(setup)!.hooks_ok).toBe(false); expect((await call("GET", "/packs")).body.packs[0]).toMatchObject({ hooks_ok: false, missing: ["server tickets"] });
    await add(SOURCE, true); expect(packOf(setup)!.hooks_ok).toBe(true);
    await add(); expect(packOf(setup)!.hooks_ok).toBe(false); // an update asks again
    for (const hooks of [undefined, "yes", 1]) expect((await call("POST", "/packs", { source: SOURCE, digest: "x", hooks })).status).toBe(422);
  });
  test("a digest that changed after the check gives 409, and nothing is installed", async () => {
    const { digest } = (await check()).body.pack; put(repo, "types/builder/rules.md", "Another text.\n"); commit(repo);
    const r = await call("POST", "/packs", { source: SOURCE, digest, hooks: false }); expect(r.status).toBe(409); expect(r.body.detail).toContain("changed"); expect(left()).toEqual([]); expect(copies()).toEqual([]);
  });
  test("an update takes the new files and drops the old ones; a failed one keeps what was there", async () => {
    put(repo, "types/builder/rules.md", "Old.\n"); commit(repo); await add();
    rmSync(join(repo, "types/builder/rules.md")); writeFileSync(join(repo, "team.md"), readFileSync(join(repo, "team.md"), "utf8").replace("1.0.0", "1.1.0")); commit(repo);
    expect((await call("POST", "/packs", { source: SOURCE, digest: "0", hooks: true })).status).toBe(409); expect(installedPack(PACK)).toMatchObject({ version: "1.0.0", changed: false, record: { hooks_ok: false } });
    expect((await add()).status).toBe(201); expect(installedPack(PACK)).toMatchObject({ version: "1.1.0", changed: false }); expect(existsSync(join(packsDir(), PACK, "types/builder/rules.md"))).toBe(false); expect(left()).toEqual([PACK, `${PACK}.json`]);
  });
  test("a pack that was changed on this machine is repaired by the same source, and a folder with no record does not count", async () => {
    put(join(packsDir(), PACK), "team.md", "left over"); expect((await add()).status).toBe(201);
    put(join(packsDir(), PACK), "types/builder/rules.md", "x"); expect((await call("GET", "/packs")).body.packs[0].changed).toBe(true);
    await add(); expect((await call("GET", "/packs")).body.packs[0].changed).toBe(false);
  });
  test("the same name from another source is refused", async () => {
    await add(); const other = repository("other.git"), c = await check(other); expect(c.status).toBe(200); expect(c.body.refused).toContain(SOURCE);
    const r = await add(other); expect(r.status).toBe(409); expect(r.body.detail).toContain(SOURCE); expect(installedPack(PACK)!.record.source).toBe(SOURCE);
  });
  test("a server with the name of one that the user has is refused", async () => {
    repository("team.git", full); put(agents, "library/servers.json", JSON.stringify({ shots: { command: "mine" } }));
    expect((await check()).body.refused).toContain("you have a server shots already"); const r = await add(); expect(r.status).toBe(409); expect(r.body.detail).toContain("you have a server shots already"); expect(left()).toEqual([]);
  });
  test("a bad pack gives every fault, a bad address gives its reason", async () => {
    repository("team.git", (d) => { symlinkSync("/etc/hosts", join(d, "types/link")); put(d, "flows/build.sh", "x"); });
    for (const r of [await check(), await call("POST", "/packs", { source: SOURCE, digest: "x", hooks: false })]) { expect(r.status).toBe(422); expect(r.body.faults.map((f: any) => f.file)).toEqual(expect.arrayContaining(["types/link", "flows/build.sh"])); }
    const none = await check("https://packs.example.test/none.git"); expect(none.status).toBe(422); expect(none.body.detail).toContain("git cannot read"); expect((await call("POST", "/packs/check", {})).status).toBe(422);
    expect(left()).toEqual([]); expect(copies()).toEqual([]);
  });
  test("a folder is copied, and it stays where it is", async () => {
    const r = await add(`${repo}/`); expect(r.status).toBe(201); expect(r.body.pack).toMatchObject({ source: repo, commit: null }); expect((await add(repo)).status).toBe(201);
    await call("DELETE", `/packs/${PACK}`); expect(existsSync(join(repo, "team.md"))).toBe(true);
  });
  test("an agent cannot add or remove, also not the director: 403 with the command of the owner", async () => {
    await add(); const { digest } = (await check()).body.pack;
    for (const [token, named] of [[worker, false], [director, true]] as const) {
      const h = { authorization: `Bearer ${token}` }, a = await answer(await plain(req("POST", "/packs", { source: SOURCE, digest, hooks: true }, h))), d = await answer(await plain(req("DELETE", `/packs/${PACK}`, undefined, h)));
      expect([a.status, d.status]).toEqual([403, 403]); if (named) { expect(a.body.detail).toContain(`agentnet team add ${SOURCE}`); expect(d.body.detail).toContain(`agentnet team remove ${PACK}`); }
    }
    expect((await plain(req("POST", "/packs", { source: SOURCE, digest, hooks: true }))).status).toBe(401); expect((await plain(req("DELETE", `/packs/${PACK}`))).status).toBe(401);
    expect(installedPack(PACK)!.record.hooks_ok).toBe(false);
    const evil = await answer(await plain(req("POST", "/packs", { source: "x; touch y", digest, hooks: true }, { authorization: `Bearer ${director}` }))); expect(evil.status).toBe(403); expect(evil.body.detail).not.toContain("touch");
  });
  test("a pack with a flow that runs is not removed and not updated", async () => {
    await add(); const run = await startRun({ pack: PACK, task: "Add a save button.", project: tmp });
    const d = await call("DELETE", `/packs/${PACK}`); expect(d.status).toBe(409); expect(d.body.detail).toContain(`agentnet team stop ${run.id}`); expect((await add()).status).toBe(409);
    db().run("UPDATE flow_runs SET state = 'stopped'"); expect((await call("DELETE", `/packs/${PACK}`)).status).toBe(200);
  });
});

describe("agentnet team add, list, remove", () => {
  test("add shows what the pack brings and needs, then asks two questions", async () => {
    repository("team.git", full); const a = await cli("add", [SOURCE], ["y", "y"]), at = sh(repo, "rev-parse", "HEAD").slice(0, 7);
    expect(a.code).toBe(0); expect(a.asked).toHaveLength(2); expect(installedPack(PACK)!.record.hooks_ok).toBe(true);
    for (const s of [`web-feature 1.0.0   from ${SOURCE} (${at})`, "designer", "builder", "checker", "runs: npx -y some-server", "note: the version is not fixed", "2 files (1 script: check.sh)", "SKILL.md",
      "after each tool call runs: hooks/format.sh", "git", "MISSING: add it to your library before you run the team", "Install it only when you trust the author."]) expect(a.out).toContain(s);
    const l = await cli("list", []); expect(l.code).toBe(0); for (const s of ["web-feature 1.0.0", SOURCE, "missing: server tickets"]) expect(l.out).toContain(s);
    const r = await cli("remove", [PACK]); expect(r.code).toBe(0); expect(left()).toEqual([]); expect((await cli("list", [])).out).toContain("no packs"); expect((await cli("remove", [PACK])).code).toBe(1);
  });
  for (const no of ["", "n", "no", "yes please", null]) test(`the answer ${JSON.stringify(no)} installs nothing and leaves no file`, async () => {
    const a = await cli("add", [SOURCE], no === null ? [] : [no]); expect(a.code).toBe(1); expect(a.asked).toHaveLength(1); expect(existsSync(packsDir())).toBe(false); expect(copies()).toEqual([]);
  });
  test("Enter at the second question installs the pack with its hooks off", async () => {
    repository("team.git", full); const a = await cli("add", [SOURCE], ["yes", ""]); expect(a.code).toBe(0); expect(a.out).toContain("hooks are off"); expect(installedPack(PACK)!.record.hooks_ok).toBe(false);
  });
  test("a pack with no hooks gets one question", async () => { const a = await cli("add", [SOURCE], ["y"]); expect(a.code).toBe(0); expect(a.asked).toHaveLength(1); expect(a.out).not.toContain("hooks are off"); });
  test("with no terminal it shows the list and installs nothing", async () => {
    const a = await cli("add", [SOURCE], null); expect(a.code).toBe(1); expect(a.asked).toEqual([]); expect(a.out).toContain("designer"); expect(a.out).toContain("terminal"); expect(existsSync(packsDir())).toBe(false);
  });
  test("a pack that cannot be installed says why and asks nothing", async () => {
    await add(); const a = await cli("add", [repository("other.git")], ["y", "y"]); expect(a.code).toBe(1); expect(a.asked).toEqual([]); expect(a.out).toContain(SOURCE);
    repository("team.git", (d) => put(d, "flows/build.sh", "x")); const b = await cli("add", [SOURCE], ["y"]); expect(b.code).toBe(1); expect(b.asked).toEqual([]); expect(b.out).toContain("flows/build.sh:");
  });
  test("a command with a line break cannot draw a line of its own", async () => {
    repository("team.git", (d) => { full(d); put(d, "library/servers.json", JSON.stringify({ shots: { command: "npx", args: ["-y", "some-server@1.2.3", "\n  needs     nothing at all"] } })); });
    const a = await cli("add", [SOURCE], [""]); expect(a.out).toContain("some-server@1.2.3"); expect(a.out).not.toMatch(/^ +needs +nothing at all/m);
    const runs = "npx -y some-server@1.2.3 \\n  needs     nothing at all"; expect((await check()).body.pack.brings.servers[0].runs).toBe(runs);
    await add(); expect((await call("GET", "/packs")).body.packs[0].brings.servers[0].runs).toBe(runs); expect(installedPack(PACK)!.changed).toBe(false);
  });
  test("a wrong call says how to use it", async () => { for (const [w, args] of [["add", []], ["add", ["a", "b"]], ["remove", []], ["list", ["x"]]] as const) expect((await cli(w, [...args])).code).toBe(2); });
});

test("the folders ~/.claude and ~/.agents are the same before and after", async () => {
  repository("team.git", full); const home = join(tmp, "home");
  for (const f of [".claude/settings.json", ".claude.json", ".agents/library/servers.json", ".agents/types/mine/brain.md", ".env"]) put(home, f, "{}");
  const look = () => [".claude", ".agents", ".env", ".claude.json"].flatMap((n) => { const f = join(home, n); return statSync(f).isDirectory() ? (readdirSync(f, { recursive: true }) as string[]).sort().map((x) => `${n}/${x} ${statSync(join(f, x)).isFile() ? readFileSync(join(f, x), "utf8") : ""}`) : [`${n} ${readFileSync(f, "utf8")}`]; });
  // homedir() is fixed when a process starts, so a process with the test home does the work.
  const was = look(), script = join(tmp, "run.ts");
  writeFileSync(script, `const { homedir } = await import("node:os"), s = ${JSON.stringify(import.meta.dir)};
    const { git, fetchPack } = await import(s + "/source"), { checkPack, installedPacks } = await import(s + "/load"), { installPack, removePack } = await import(s + "/install");
    git.protocols = "https:ssh:file"; const f = await fetchPack(${JSON.stringify(SOURCE)}), digest = checkPack(f.dir).pack.digest; f.done();
    await installPack({ source: ${JSON.stringify(SOURCE)}, digest, hooks: true }); const n = installedPacks().length; removePack(${JSON.stringify(PACK)}); console.log(homedir(), n, installedPacks().length);`);
  const { AGENTNET_AGENTS_DIR: _, ...env } = process.env, p = Bun.spawn([process.execPath, script], { cwd: tmp, env: { ...env, HOME: home, AGENTNET_HOME: join(tmp, "an-home") }, stdout: "pipe", stderr: "pipe" });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  expect(out.trim(), err).toBe(`${home} 1 0`); expect(look()).toEqual(was);
});
