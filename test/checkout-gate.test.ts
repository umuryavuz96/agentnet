// A spawned agent must not write to the main checkout (G685): briefs said "worktree only" and agents still did.
import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { checkoutGate } = (await import(`../plugin/claude/hooks/register.ts${"?checkout"}`)) as { checkoutGate: (t: string, e: Record<string, unknown>, main: string, cwd: string, home: string, texts?: Record<string, string>) => string | null };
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
    `cd ${main} && grep -n "a > b" src/x.ts`, `cd ${main} && git log --format='%h -> %s'`,
    `cd ${main} && cat > /tmp/note <<EOF\na -> b\nEOF`, `cd "$S" && echo a > x`, "echo a > $OUT/x",
  ]) expect([c, bash(c)]).toEqual([c, null]);
});

const refused = (c: string, got: string | null) => expect([c, got]).toEqual([c, expect.stringContaining("main checkout")]);
const passes = (c: string, got: string | null) => expect([c, got]).toEqual([c, null]);

test("tee, cp and mv into the main checkout are refused (G705)", () => {
  for (const c of [
    `echo a | tee ${main}/x`, `tee -a ${wt}/ok ${main}/x`, `echo a | gtee ${main}/x`, `sudo tee ${main}/x`, `cp a ${main}/src/`, `gcp a b ${main}/src`,
    `cp -t ${main} a b`, `gcp --target-directory=${main} a`, `gcp --target-directory ${main} a`, `mv a ${main}/x`, `mv ${main}/src/x.ts /tmp/x`,
    `gmv -t /tmp ${main}/src/x.ts`, `cd ${main} && cp /tmp/a b`, `if true; then cp a ${main}/x; fi`, `env -i X=1 nohup cp a ${main}/x`,
    `! { time cp a ${main}/x; }`,
  ]) refused(c, bash(c));
});

test("tee, cp and mv elsewhere, reads from main, quotes and comments pass", () => {
  for (const c of [
    `echo a | tee ${wt}/x`, `tee -a ${wt}/ok ${wt}/x`, `sudo tee ${wt}/x`, `cp a ${wt}/src/`, `cp -t ${wt} a b`, `mv a ${wt}/x`, `mv ${wt}/src/x.ts /tmp/x`,
    `cd ${wt} && cp /tmp/a b`, `if true; then cp a ${wt}/x; fi`, `cp ${main}/src/x.ts ${wt}/x`, `cp -R ${main}/web/dist /tmp/d`,
    `echo "cp a ${main}/x"`, `ls # cp a ${main}/x`, `# it's: cp a ${main}/x`, `echo a#b; ls ;# > ${main}/x`,
  ]) passes(c, bash(c));
  refused("a # inside a word starts no comment", bash(`echo a#b > ${main}/x`));
});

const runs = ["bash s.sh", "sh s.sh", "zsh -x s.sh", "bash -eo pipefail s.sh", "source s.sh", ". s.sh", "./s.sh", `bash ${wt}/s.sh`, `sudo bash s.sh`];
const run = (c: string, text: string) => checkoutGate("Bash", { command: c }, main, wt, home, { [`${wt}/s.sh`]: text });

const writes = [
  "merge x", "commit -m x", "reset --hard", "checkout x", "switch x", "rebase x", "cherry-pick abc", "revert abc", "pull", "am x.patch",
  "stash", "stash push", "stash pop", "stash drop", "branch --force a b", "branch -D a", "branch -f a b", "branch -fd a",
];
const denied = (sub: string) => `agentnet: refused: git ${sub} changes the main checkout ${main}. A spawned agent never does that. Make your own worktree (git -C ${main} worktree add ${main}-wt/<ticket> -b work/<ticket>) and work there.`;

test("a git write in the main checkout is refused and the text names the command (G739)", () => {
  for (const w of writes) expect([w, bash(`git ${w}`, main)]).toEqual([w, denied(w.split(" ")[0]!)]);
  for (const c of [
    `git -C ${main} merge x`, `cd ${main} && git merge --ff-only work/G1`, `cd ${main} && git merge work/G1 2>&1 >/dev/null`,
    `git --no-pager -c a=b -C ${main} commit -m x`, `/usr/bin/git -C ${main} pull`, `git -C ${main}/src reset --hard`, "git -C ~/projects -C agentnet merge x",
    `git -C ${main} -C src commit -m x`, `git --git-dir /tmp/g --work-tree /tmp --namespace n --config-env a=B -C ${main} commit`, `git --git-dir=/tmp/g -C ${main} commit`,
    `git -C "$X" -C ${main} merge x`, `GIT_EDITOR=true sudo git -C ${main} rebase x`,
  ]) refused(c, bash(c));
  refused("relative -C from the parent of main", bash("git -C agentnet merge x", "/h/projects"));
});

test("a git write in a worktree passes (G739)", () => {
  for (const w of writes) passes(w, bash(`git ${w}`));
  for (const c of [`git -C ${wt} merge x`, `cd ${wt} && git commit -m x`, `git -C ${main}/.claude/worktrees/a commit -m x`]) passes(c, bash(c, main));
});

test("git reads, other git commands, quotes, comments and unknown paths pass in main (G739)", () => {
  for (const c of [
    "git merge-base a b", "git merge-tree a b", "git log --merges", "git diff", "git show HEAD", "git status", "git worktree list",
    `git worktree add ${wt} -b work/G1`, "git branch", "git branch -d a", "git branch --format='%(refname)'", "git fetch", "git stash list", "git stash show -p",
    'echo "git merge x"', "# git merge x", "ls # git merge x", 'git -C "$X" merge x', 'git -C "$X" -C src merge x', 'cd "$X" && git commit -m x',
    "git update-ref a b", "git --version",
  ]) passes(c, bash(c, main));
  expect(checkoutGate("Bash", { command: "git merge x" }, "", main, home)).toBeNull(); // root and terminal sessions
});

// each of these changes files or the index in the checkout (G741)
const treeWrites = [
  "restore x", "restore --staged x", "clean -fd", "clean -f -e node_modules", "clean -fenode", "apply x.patch", "apply --3way x.patch",
  "apply --stat --apply x.patch", "rm x", "rm --cached x", "mv a b",
];

test("restore, clean, apply, rm and mv are refused in main and pass in a worktree (G741)", () => {
  for (const w of treeWrites) {
    const sub = w.split(" ")[0]!;
    expect([w, bash(`git ${w}`, main)]).toEqual([w, denied(sub)]);
    expect([w, bash(`git -C ${main} ${w}`)]).toEqual([w, denied(sub)]);
    for (const dir of [wt, `${main}/.claude/worktrees/a`]) { passes(w, bash(`git ${w}`, dir)); passes(w, bash(`git -C ${dir} ${w}`, main)); }
  }
});

test("dry-run clean and check-only apply pass in main (G741)", () => {
  for (const w of ["clean -n", "clean --dry-run", "clean -nd", "clean -fdn", "apply --check x.patch", "apply --stat x.patch", "apply --numstat x.patch", "apply --summary x.patch"]) {
    passes(w, bash(`git ${w}`, main));
    passes(w, bash(`git -C ${main} ${w}`));
  }
});

test("a shell script that runs a git write in main is refused (G739)", () => {
  for (const c of runs) refused(c, run(c, `git -C ${main} merge x`));
  refused("the script runs in main", checkoutGate("Bash", { command: `cd ${main} && bash ${wt}/s.sh` }, main, wt, home, { [`${wt}/s.sh`]: "git merge x" }));
  passes("the script runs in the worktree", run("bash s.sh", "git merge x"));
});

test("a shell script that writes into the main checkout is refused (G705)", () => {
  for (const text of [`echo a > ${main}/x`, `cp a ${main}/x`, `#!/bin/sh\n# <<EOF in a comment\ncp a ${main}/x`])
    for (const c of runs) refused(`${c} | ${text}`, run(c, text));
  refused("the script runs in the directory of the run", checkoutGate("Bash", { command: `cd ${main} && bash ${wt}/s.sh` }, main, wt, home, { [`${wt}/s.sh`]: "echo a > x" }));
});

test("a script that writes elsewhere, a syntax check and a missing script pass", () => {
  for (const c of runs) passes(c, run(c, `# cp a ${main}/x\necho a > ${wt}/x\ncp ${main}/a ${wt}/b`));
  for (const c of ["bash -n s.sh", "sh -c s.sh", "cat s.sh", "bash missing.sh"]) passes(c, run(c, `echo a > ${main}/x`));
});

test("the hook refuses a spawned agent's Edit in the checkout that hello names, and passes the worktree", async () => {
  const { register } = await import(`../plugin/claude/hooks/register.ts${"?checkouthook"}`);
  const tokenFile = join(mkdtempSync(join(tmpdir(), "sd-co-")), "a.token"); writeFileSync(tokenFile, "tok");
  type H = (...a: unknown[]) => Promise<unknown>;
  const handlers: Record<string, H> = {};
  register((name: string, ...rest: unknown[]) => { if (rest.length === 1) handlers[name] = rest[0] as H; });
  const $ = {
    env: { get: async (k: string) => (k === "AGENTNET_TOKEN_FILE" ? tokenFile : k === "HOME" ? home : null) },
    fs: { read: async (p: string) => { if (p === tokenFile) return "tok"; if (p === `${wt}/s.sh`) return `cp a ${main}/x`; throw new Error("ENOENT"); } },
    session: { id: async () => "sid", model: async () => "m", version: async () => ({ version: "2.1.331" }), append: async () => {}, cwd: async () => wt },
    process: { run: async () => ({ stdout: "4242\n" }) }, ui: { status: () => {}, log: () => {} }, tool: { register: async () => {} },
    clock: { after: () => {}, sleep: async () => {} },
    http: { fetch: async () => ({ ok: true, status: 200, text: JSON.stringify({ root: false, main_checkout: main }) }) },
  };
  await handlers["session.start"]!($, {}, async (x: unknown) => x);
  const edit = (file_path: string) => handlers["tool.call"]!($, { tool: "Edit", file_path, tool_use_id: "t", agentId: "sub" }, Object.assign(async () => ({ result: "ran" }), { origin: undefined }));
  expect(await edit(`${main}/src/x.ts`)).toEqual({ deny: expect.stringContaining("main checkout") });
  expect(await edit(`${wt}/src/x.ts`)).toEqual({ result: "ran" });
  const sh = (command: string) => handlers["tool.call"]!($, { tool: "Bash", command, tool_use_id: "b", agentId: "sub" }, Object.assign(async () => ({ result: "ran" }), { origin: undefined }));
  expect(await sh("bash s.sh")).toEqual({ deny: expect.stringContaining("main checkout") });
  expect(await sh("bash missing.sh")).toEqual({ result: "ran" });
  expect(await sh(`git -C ${main} merge --ff-only work/G1`)).toEqual({ deny: expect.stringContaining("git merge changes the main checkout") });
  expect(await sh(`git -C ${wt} merge x`)).toEqual({ result: "ran" });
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

test("the hook never reads a /dev path as a script (G705)", async () => {
  const { register } = await import(`../plugin/claude/hooks/register.ts${"?devhook"}`);
  const tokenFile = join(mkdtempSync(join(tmpdir(), "sd-dev-")), "a.token"); writeFileSync(tokenFile, "tok");
  type H = (...a: unknown[]) => Promise<unknown>;
  const handlers: Record<string, H> = {};
  register((name: string, ...rest: unknown[]) => { if (rest.length === 1) handlers[name] = rest[0] as H; });
  const reads: string[] = [];
  const $ = {
    env: { get: async (k: string) => (k === "AGENTNET_TOKEN_FILE" ? tokenFile : k === "HOME" ? home : null) },
    fs: { read: async (p: string) => { reads.push(p); if (p === tokenFile) return "tok"; if (p.startsWith("/dev/")) return new Promise(() => {}); throw new Error("ENOENT"); } },
    session: { id: async () => "sid", model: async () => "m", version: async () => ({ version: "2.1.331" }), append: async () => {}, cwd: async () => wt },
    process: { run: async () => ({ stdout: "4242\n" }) }, ui: { status: () => {}, log: () => {} }, tool: { register: async () => {} },
    clock: { after: () => {}, sleep: async () => {} },
    http: { fetch: async () => ({ ok: true, status: 200, text: JSON.stringify({ root: false, main_checkout: main }) }) },
  };
  await handlers["session.start"]!($, {}, async (x: unknown) => x);
  const sh = (command: string) => handlers["tool.call"]!($, { tool: "Bash", command, tool_use_id: "d", agentId: "sub" }, Object.assign(async () => ({ result: "ran" }), { origin: undefined }));
  for (const c of ["curl x | bash /dev/stdin", "bash /dev/fd/0", ". /dev/zero"]) expect([c, await sh(c)]).toEqual([c, { result: "ran" }]);
  expect(reads.filter((p) => p.startsWith("/dev/"))).toEqual([]);
});
