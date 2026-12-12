// Gets a pack from where its author keeps it: a git address or a folder. It starts nothing of the pack.
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Fetched } from "./types";

/** What git may speak. A test adds `file`. */
export const git = { protocols: "https:ssh", timeoutMs: 60_000 };
const ADDRESS = /^(https:\/\/|ssh:\/\/|[\w.-]+@[\w.-]+:)[\w.~/:@%+-]+$/;

export async function fetchPack(source: string): Promise<Fetched> {
  const s = source.trim();
  if (/^(\/|~\/|\.{1,2}(\/|$))/.test(s)) {
    const dir = resolve(s.replace(/^~(?=\/)/, homedir()));
    if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new Error(`there is no folder ${dir}`);
    return { dir, commit: null, done: () => {} };
  }
  if (!ADDRESS.test(s)) throw new Error("a pack comes from a folder (a full path) or from a git address that starts with https://, ssh:// or git@");
  if (/^https:\/\/[^/]*@/.test(s)) throw new Error("the address holds a user name or a key: remove it, and let git sign in by itself");
  const tmp = mkdtempSync(join(tmpdir(), "agentnet-pack-")), dir = join(tmp, "pack"), done = () => rmSync(tmp, { recursive: true, force: true });
  const run = async (...args: string[]) => {
    const p = Bun.spawn(["git", "-c", "core.hooksPath=/dev/null", ...args], { stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: git.timeoutMs, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_LFS_SKIP_SMUDGE: "1", GIT_ALLOW_PROTOCOL: git.protocols } });
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    if (code !== 0) throw new Error(`git cannot read ${s}: ${err.trim().split("\n").at(-1) || "no answer in time"}`);
    return out.trim();
  };
  try { await run("clone", "--quiet", "--depth", "1", "--no-recurse-submodules", "--", s, dir); return { dir, commit: await run("-C", dir, "rev-parse", "HEAD"), done }; } catch (e) { done(); throw e; }
}
