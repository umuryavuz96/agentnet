import { afterAll, expect, test } from "bun:test";
import { cpSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkPack } from "./load";
import { fetchPack, git } from "./source";

const EXAMPLE = join(import.meta.dir, "../../examples/packs/web-feature"), tmp = mkdtempSync(join(tmpdir(), "pack-src-")), repo = join(tmp, "team.git");
const sh = (...a: string[]) => { const r = Bun.spawnSync(["git", "-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com", ...a]); if (r.exitCode) throw new Error(r.stderr.toString()); return r.stdout.toString().trim(); };
cpSync(EXAMPLE, repo, { recursive: true }); sh("init", "-q"); sh("add", "."); sh("commit", "-qm", "one");
const before = process.env.GIT_CONFIG_GLOBAL; // the test address leads to the local repository, so nothing goes to the network
writeFileSync(join(tmp, "gitconfig"), `[url "file://${tmp}/"]\n\tinsteadOf = https://packs.example.test/\n`); process.env.GIT_CONFIG_GLOBAL = join(tmp, "gitconfig");
afterAll(() => { if (before === undefined) delete process.env.GIT_CONFIG_GLOBAL; else process.env.GIT_CONFIG_GLOBAL = before; git.protocols = "https:ssh"; rmSync(tmp, { recursive: true, force: true }); });

test("a folder is used where it is", async () => {
  const f = await fetchPack(EXAMPLE); expect(f).toMatchObject({ dir: EXAMPLE, commit: null }); f.done(); expect(existsSync(EXAMPLE)).toBe(true);
  await expect(fetchPack(join(tmp, "none"))).rejects.toThrow("there is no folder");
});
test("a git address gives a copy with its commit, and done removes it", async () => {
  git.protocols = "https:ssh:file";
  const f = await fetchPack("https://packs.example.test/team.git");
  expect(f.commit).toBe(sh("rev-parse", "HEAD")); expect(checkPack(f.dir).ok).toBe(true);
  f.done(); expect(existsSync(f.dir)).toBe(false);
  await expect(fetchPack("https://packs.example.test/none.git")).rejects.toThrow("git cannot read https://packs.example.test/none.git");
});
test("git speaks only https and ssh", async () => { git.protocols = "https:ssh"; await expect(fetchPack("https://packs.example.test/team.git")).rejects.toThrow("not allowed"); });
for (const s of ["ext::sh -c id", "--upload-pack=id", "file:///etc", "http://x.test/a", "https://x.test/a b", "https://x.test/$(id)", ""])
  test(`refused: ${s || "(empty)"}`, async () => { await expect(fetchPack(s)).rejects.toThrow("a pack comes from a folder"); });
test("an address with a key in it is refused", async () => { await expect(fetchPack("https://me:key@x.test/a")).rejects.toThrow("remove it"); });
