// A spawned agent must not write to the main checkout (G685): briefs said "worktree only" and agents still did.
import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { checkoutGate } = (await import(`../plugin/hooks/register.ts${"?checkout"}`)) as { checkoutGate: (t: string, e: Record<string, unknown>, main: string, cwd: string, home: string) => string | null };
const home = "/h", main = "/h/projects/agentnet", wt = "/h/projects/agentnet-wt/G1";
const gate = (tool: string, ev: Record<string, unknown>, cwd = wt) => checkoutGate(tool, ev, main, cwd, home);
const bash = (command: string, cwd = wt) => gate("Bash", { command }, cwd);

test("file tools: the main checkout is refused, a worktree passes", () => {
  for (const [t, k] of [["Edit", "file_path"], ["Write", "file_path"], ["NotebookEdit", "notebook_path"]] as const) {
    expect(gate(t, { [k]: `${main}/src/x.ts` })).toContain("main checkout");
    expect(gate(t, { [k]: `${wt}/../../agentnet/src/x.ts` })).toContain("main checkout");
    expect(gate(t, { [k]: `${wt}/src/x.ts` })).toBeNull();
    expect(gate(t, { [k]: `${main}/.claude/worktrees/a/src/x.ts` })).toBeNull();
  }
  expect(gate("Read", { file_path: `${main}/src/x.ts` })).toBeNull();
  expect(checkoutGate("Edit", { file_path: `${main}/src/x.ts` }, "", wt, home)).toBeNull(); // no checkout named: no guard
});

test("Bash redirects and sed -i into the main checkout are refused", () => {
  for (const c of [
    `echo a > ${main}/src/x.ts`, `echo a >>${main}/src/x.ts`, `bun test 2> "${main}/log"`, "echo a &> ~/projects/agentnet/log", "echo a > $HOME/projects/agentnet/x",
    `sed -i '' 's/a/b/' ${main}/src/x.ts`, `sed -i.bak -e s/a/b/ ${main}/src/x.ts`, `/usr/bin/sed -E -i '' 's/a/b/' ${main}/x`,
    `cd ${main} && echo a > src/x.ts`, `cd ${main}; sed -i '' s/a/b/ src/x.ts`, `cat > ${main}/x <<'EOF'\nbody\nEOF`,
  ]) expect([c, bash(c)]).toEqual([c, expect.stringContaining("main checkout")]);
  expect(bash("echo a > x.ts", main)).toContain("main checkout");
});

test("Bash writes elsewhere, reads and quoted text pass", () => {
  for (const c of [
    `echo a > ${wt}/src/x.ts`, "echo a > x.ts", `cat ${main}/src/x.ts > out.txt`, `sed -n 1,5p ${main}/src/x.ts`, `sed -i '' 's/a/b/' src/x.ts`,
    `cd ${main} && git merge work/G1 2>&1 >/dev/null`, `cd ${main} && grep -n "a > b" src/x.ts`, `cd ${main} && git log --format='%h -> %s'`,
    `cd ${main} && cat > /tmp/note <<EOF\na -> b\nEOF`, `cd "$S" && echo a > x`, "echo a > $OUT/x",
  ]) expect([c, bash(c)]).toEqual([c, null]);
});

test("the hook refuses a spawned agent's Edit in the checkout that hello names, and passes the worktree", async () => {
  const { register } = await import(`../plugin/hooks/register.ts${"?checkouthook"}`);
  const tokenFile = join(mkdtempSync(join(tmpdir(), "sd-co-")), "a.token"); writeFileSync(tokenFile, "tok");
  type H = (...a: unknown[]) => Promise<unknown>;
  const handlers: Record<string, H> = {};
  register((name: string, ...rest: unknown[]) => { if (rest.length === 1) handlers[name] = rest[0] as H; });
  const $ = {
    env: { get: async (k: string) => (k === "AGENTNET_TOKEN_FILE" ? tokenFile : k === "HOME" ? home : null) }, fs: { read: async () => "tok" },
    session: { id: async () => "sid", model: async () => "m", version: async () => ({ version: "2.1.331" }), append: async () => {}, cwd: async () => wt },
    process: { run: async () => ({ stdout: "4242\n" }) }, ui: { status: () => {}, log: () => {} }, tool: { register: async () => {} },
    clock: { after: () => {}, sleep: async () => {} },
    http: { fetch: async () => ({ ok: true, status: 200, text: JSON.stringify({ root: false, main_checkout: main }) }) },
  };
  await handlers["session.start"]!($, {}, async (x: unknown) => x);
  const edit = (file_path: string) => handlers["tool.call"]!($, { tool: "Edit", file_path, tool_use_id: "t", agentId: "sub" }, Object.assign(async () => ({ result: "ran" }), { origin: undefined }));
  expect(await edit(`${main}/src/x.ts`)).toEqual({ deny: expect.stringContaining("main checkout") });
  expect(await edit(`${wt}/src/x.ts`)).toEqual({ result: "ran" });
});

test("hello names the main checkout to a spawned agent only", async () => {
  process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-co-"));
  const { Database } = await import("bun:sqlite"), { Hono } = await import("hono");
  const { useDatabase } = await import("../src/core/db"), { tracing } = await import("../src/core/http");
  const st = await import("../src/net/store"), rt = await import("../src/net/routes"), { repoOf } = await import("../src/net/copies");
  useDatabase(new Database(":memory:")); st._reset();
  type Env = import("../src/core/http").Env;
  const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
  const named = async (token: string) => ((await (await app.request("/api/v1/agentnet/hello", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: "{}" })).json()) as { main_checkout: string | null }).main_checkout;
  const make = (name: string, extra: Record<string, unknown> = {}) => rt.createAgent({ name, job: "t", by: "test", ...extra }).token;
  const main = repoOf(import.meta.dir)!;
  expect(main).toBeTruthy();
  expect(await named(make("root", { standing: true }))).toBeNull();
  expect(await named(make("co-worker"))).toBe(main);
  expect(await named(make("terminal-co", { kind: "member", origin: "terminal" }))).toBeNull();
});
